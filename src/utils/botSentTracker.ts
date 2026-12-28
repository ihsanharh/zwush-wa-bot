/**
 * Tracks outbound WhatsApp messages sent programmatically by the bot so incoming
 * `fromMe: true` echo events can be distinguished from manual admin replies typed
 * on the bot's WhatsApp phone or WhatsApp Web.
 */
export class BotSentMessageTracker {
    private readonly sentIds = new Map<string, number>();
    private readonly inFlightByJid = new Map<string, number>();
    private readonly unidentifiedRecentByJid = new Map<string, number[]>();
    private readonly idTtlMs: number;
    private readonly fallbackWindowMs: number;

    constructor(idTtlMs = 5 * 60 * 1000, fallbackWindowMs = 4000) {
        this.idTtlMs = idTtlMs;
        this.fallbackWindowMs = fallbackWindowMs;
    }

    private normalizeJid(jid: string): string {
        return jid.trim().toLowerCase().replace(/:[0-9]+(?=@)/, "");
    }

    private prune(now: number): void {
        if (this.sentIds.size > 500) {
            for (const [id, expiresAt] of this.sentIds.entries()) {
                if (expiresAt <= now) this.sentIds.delete(id);
            }
        }
        if (this.unidentifiedRecentByJid.size > 200) {
            for (const [jid, list] of this.unidentifiedRecentByJid.entries()) {
                const active = list.filter((exp) => exp > now);
                if (active.length === 0) this.unidentifiedRecentByJid.delete(jid);
                else this.unidentifiedRecentByJid.set(jid, active);
            }
        }
    }

    /**
     * Extracts a message ID from a zapo-js or Baileys send result.
     */
    static extractMessageId(sendResult: unknown): string | undefined {
        if (!sendResult || typeof sendResult !== "object") return undefined;
        const obj = sendResult as Record<string, any>;
        const raw = obj.id ?? obj.key?.id;
        return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
    }

    /**
     * Marks a bot send as in-flight before calling the underlying transport,
     * covering echoes that arrive before the send promise resolves.
     */
    beginSend(jid: string): void {
        const key = this.normalizeJid(jid);
        this.inFlightByJid.set(key, (this.inFlightByJid.get(key) || 0) + 1);
    }

    /**
     * Completes a tracked bot send. Records its message ID when available, or
     * allocates one short-lived fallback slot for transports that omit IDs.
     */
    endSend(jid: string, sendResult?: unknown, failed = false): void {
        const now = Date.now();
        const key = this.normalizeJid(jid);
        const current = this.inFlightByJid.get(key) || 0;
        if (current <= 1) this.inFlightByJid.delete(key);
        else this.inFlightByJid.set(key, current - 1);

        if (failed) return;

        const msgId = BotSentMessageTracker.extractMessageId(sendResult);
        if (msgId) {
            this.recordId(msgId, now);
            return;
        }

        const list = (this.unidentifiedRecentByJid.get(key) || []).filter((exp) => exp > now);
        list.push(now + this.fallbackWindowMs);
        this.unidentifiedRecentByJid.set(key, list);
        this.prune(now);
    }

    /**
     * Explicitly records a known bot-sent message ID.
     */
    recordId(messageId: string, now = Date.now()): void {
        const clean = messageId.trim();
        if (!clean) return;
        this.sentIds.set(clean, now + this.idTtlMs);
        this.prune(now);
    }

    /**
     * Wraps an async send operation so it is tracked atomically.
     */
    async trackSend<T>(jid: string, sendFn: () => Promise<T>): Promise<T> {
        this.beginSend(jid);
        try {
            const res = await sendFn();
            this.endSend(jid, res, false);
            return res;
        } catch (err) {
            this.endSend(jid, undefined, true);
            throw err;
        }
    }

    /**
     * Returns true if an incoming `fromMe` event matches a message sent by the bot.
     */
    isBotSent(messageId: string | undefined, remoteJid: string): boolean {
        const now = Date.now();
        if (messageId) {
            const clean = messageId.trim();
            const exp = this.sentIds.get(clean);
            if (exp && exp > now) {
                return true;
            }
            if (exp) this.sentIds.delete(clean);
        }

        const key = this.normalizeJid(remoteJid);
        if ((this.inFlightByJid.get(key) || 0) > 0) {
            return true;
        }

        const recent = this.unidentifiedRecentByJid.get(key);
        if (recent && recent.length > 0) {
            const active = recent.filter((exp) => exp > now);
            if (active.length > 0) {
                active.shift();
                if (active.length === 0) this.unidentifiedRecentByJid.delete(key);
                else this.unidentifiedRecentByJid.set(key, active);
                return true;
            }
            this.unidentifiedRecentByJid.delete(key);
        }

        return false;
    }
}
