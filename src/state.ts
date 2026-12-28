import fs from "node:fs";
import path from "node:path";
import type { Language } from "./i18n";
import { config } from "./config";

export type StepStatus =
    | "IDLE"
    | "AWAITING_SUPPORT_CONFIRMATION"
    | "LIVE_CHAT"
    | "ADMIN_AWAITING_VOUCHER_CODE"
    | "ADMIN_AWAITING_VOUCHER_TYPE"
    | "ADMIN_AWAITING_VOUCHER_VALUE"
    | "ADMIN_AWAITING_VOUCHER_MAX_USES"
    | "ADMIN_AWAITING_VOUCHER_ACTION_CODE"
    | "ADMIN_AWAITING_VOUCHER_EDIT_DISCOUNT"
    | "ADMIN_AWAITING_VOUCHER_EDIT_MAX_USES"
    | "ADMIN_AWAITING_VOUCHER_GLOBAL_DISCOUNT"
    | "ADMIN_AWAITING_FEATURED_IMAGE"
    | "ADMIN_AWAITING_FEATURED_MESSAGE"
    | "ADMIN_AWAITING_FEATURED_ITEM"
    | "ADMIN_AWAITING_FEATURED_CONFIRM";

export interface AdminVoucherDraft {
    code?: string;
    discountType?: "PERCENT" | "FLAT";
    discountValue?: number;
    maxUses?: number | null;
    targetCode?: string;
}

export interface AdminFeaturedDraft {
    imageBase64?: string;
    imageMimetype?: "image/jpeg" | "image/png" | "image/webp";
    keepExistingImage?: boolean;
    existingImageBuffer?: Buffer;
    existingImageMimetype?: string;
    customMessage?: string;
    existingMessage?: string;
    itemName?: string;
    itemId?: string;
    existingItemName?: string;
    candidateItems?: Array<{ id: string; name: string }>;
    isEditing?: boolean;
}

export interface UserSession {
    step: StepStatus;
    adminVoucherDraft?: AdminVoucherDraft;
    language?: Language;
    lastUpdated: number;
    liveChatOrderId?: string;
    liveChatSilent?: boolean;
    pendingSupportOrderId?: string;
    lastGreetingAt?: number;
}

export class StateManager {
    private readonly sessions = new Map<string, UserSession>();
    private readonly userLanguages = new Map<string, Language>();
    private readonly syncedUsers = new Set<string>();
    private readonly ttlMs: number;
    private readonly stateFilePath: string;
    private readonly userPreferencesFilePath: string;
    private maintenanceMode: boolean;

    constructor(ttlMs = 5 * 60 * 1000, stateFilePath?: string, userPreferencesFilePath?: string) {
        this.ttlMs = ttlMs;
        const authDir = path.dirname(config.AUTH_PATH || "./.auth/state.sqlite");
        this.stateFilePath = stateFilePath || path.join(authDir, "maintenance_state.json");
        this.userPreferencesFilePath = userPreferencesFilePath !== undefined
            ? userPreferencesFilePath
            : (process.env.NODE_ENV === "test" ? "" : path.join(authDir, "user_preferences.json"));
        this.maintenanceMode = this.loadPersistedMaintenanceMode();
        this.loadPersistedUserPreferences();
    }

    private loadPersistedMaintenanceMode(): boolean {
        try {
            if (fs.existsSync(this.stateFilePath)) {
                const raw = fs.readFileSync(this.stateFilePath, "utf-8");
                const data = JSON.parse(raw);
                if (typeof data.maintenance === "boolean") {
                    return data.maintenance;
                }
            }
        } catch (err) {
            console.warn("[StateManager] Failed to read persisted maintenance state:", err);
        }
        return config.MAINTENANCE_MODE;
    }

    private persistMaintenanceMode(enabled: boolean): void {
        try {
            const dir = path.dirname(this.stateFilePath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            fs.writeFileSync(
                this.stateFilePath,
                JSON.stringify({ maintenance: enabled, updatedAt: new Date().toISOString() }, null, 2),
                "utf-8"
            );
        } catch (err) {
            console.warn("[StateManager] Failed to persist maintenance state:", err);
        }
    }

    /**
     * Checks whether maintenance mode is enabled.
     */
    isMaintenanceMode(): boolean {
        return this.maintenanceMode;
    }

    /**
     * Toggles maintenance mode and persists setting across restarts.
     */
    setMaintenanceMode(enabled: boolean): void {
        this.maintenanceMode = enabled;
        this.persistMaintenanceMode(enabled);
    }

    /**
     * Gets user language preference, default 'id'.
     */
    getLanguage(jid: string): Language {
        return this.userLanguages.get(jid) || "id";
    }

    /**
     * Sets user language preference.
     */
    setLanguage(jid: string, lang: Language): void {
        this.userLanguages.set(jid, lang);
        const session = this.sessions.get(jid);
        if (session) {
            session.language = lang;
        }
        this.persistUserPreferences();
    }

    private loadPersistedUserPreferences(): void {
        try {
            if (!this.userPreferencesFilePath || !fs.existsSync(this.userPreferencesFilePath)) {
                return;
            }
            const raw = fs.readFileSync(this.userPreferencesFilePath, "utf-8");
            const data = JSON.parse(raw);
            if (data.languages && typeof data.languages === "object") {
                for (const [jid, lang] of Object.entries(data.languages)) {
                    if (lang === "id" || lang === "en") {
                        this.userLanguages.set(jid, lang);
                    }
                }
            }
        } catch (err) {
            console.warn("[StateManager] Failed to read persisted user preferences:", err);
        }
    }

    private persistUserPreferences(): void {
        try {
            if (!this.userPreferencesFilePath) {
                return;
            }
            const dir = path.dirname(this.userPreferencesFilePath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            const languagesObj: Record<string, string> = {};
            for (const [jid, lang] of this.userLanguages.entries()) {
                languagesObj[jid] = lang;
            }
            fs.writeFileSync(
                this.userPreferencesFilePath,
                JSON.stringify({ languages: languagesObj, updatedAt: new Date().toISOString() }, null, 2),
                "utf-8"
            );
        } catch (err) {
            console.warn("[StateManager] Failed to persist user preferences:", err);
        }
    }

    /**
     * Checks if user profile has been fetched/synced from zwush-core.
     */
    isUserSynced(jid: string): boolean {
        return this.syncedUsers.has(jid);
    }

    /**
     * Marks user as synced in memory.
     */
    markUserSynced(jid: string): void {
        this.syncedUsers.add(jid);
    }

    /**
     * Synchronizes user language preference from core service into StateManager.
     */
    syncUserProfile(jid: string, profile: { language?: Language }): void {
        this.syncedUsers.add(jid);
        if (profile.language) {
            this.userLanguages.set(jid, profile.language);
            const session = this.sessions.get(jid);
            if (session) {
                session.language = profile.language;
            }
            this.persistUserPreferences();
        }
    }

    /**
     * Returns a snapshot of all user language preferences currently cached.
     */
    getAllPreferences(): { languages: Record<string, string> } {
        const languages: Record<string, string> = {};
        for (const [jid, lang] of this.userLanguages.entries()) {
            languages[jid] = lang;
        }
        return { languages };
    }

    /**
     * Gets or creates user session, resetting if timed out.
     */
    getSession(jid: string): UserSession {
        if (this.sessions.size > 500) {
            this.cleanupExpiredSessions();
        }

        const existing = this.sessions.get(jid);
        if (!existing) {
            const fresh: UserSession = {
                step: "IDLE",
                language: this.getLanguage(jid),
                lastUpdated: Date.now()
            };
            this.sessions.set(jid, fresh);
            return fresh;
        }

        if (existing.step !== "LIVE_CHAT" && this.isExpired(existing)) {
            this.clear(jid);
            const fresh: UserSession = {
                step: "IDLE",
                language: this.getLanguage(jid),
                lastUpdated: Date.now()
            };
            this.sessions.set(jid, fresh);
            return fresh;
        }

        return existing;
    }

    /**
     * Purges expired sessions to prevent unbounded memory growth.
     */
    cleanupExpiredSessions(): void {
        const now = Date.now();
        for (const [jid, session] of this.sessions.entries()) {
            if (session.step !== "LIVE_CHAT" && now - session.lastUpdated > this.ttlMs * 2) {
                this.sessions.delete(jid);
            }
        }
    }

    /**
     * Resets session to IDLE while preserving language and greeting cooldown timestamp.
     */
    clear(jid: string): void {
        const lang = this.getLanguage(jid);
        const existing = this.sessions.get(jid);
        this.sessions.set(jid, {
            step: "IDLE",
            language: lang,
            lastUpdated: Date.now(),
            lastGreetingAt: existing?.lastGreetingAt
        });
    }

    /**
     * Gets timestamp of when greeting or maintenance notice was last sent to user.
     */
    getLastGreetingAt(jid: string): number | undefined {
        return this.sessions.get(jid)?.lastGreetingAt;
    }

    /**
     * Sets timestamp of when greeting or maintenance notice was last sent to user.
     */
    setLastGreetingAt(jid: string, timestamp: number = Date.now()): void {
        const session = this.getSession(jid);
        session.lastGreetingAt = timestamp;
    }

    /**
     * Checks if session exceeded inactivity TTL.
     */
    isExpired(session: UserSession): boolean {
        return Date.now() - session.lastUpdated > this.ttlMs;
    }

    /**
     * Cancels pending support consent request.
     */
    cancelSupportConsent(jid: string): void {
        const session = this.sessions.get(jid);
        if (session && session.step === "AWAITING_SUPPORT_CONFIRMATION") {
            session.step = "IDLE";
            session.pendingSupportOrderId = undefined;
            session.lastUpdated = Date.now();
        }
    }

    /**
     * Puts user session into LIVE_CHAT mode.
     */
    startLiveChat(jid: string, orderId?: string, options?: { silent?: boolean }): void {
        const session = this.getSession(jid);
        session.step = "LIVE_CHAT";
        session.liveChatOrderId = orderId || session.pendingSupportOrderId;
        session.liveChatSilent = Boolean(options?.silent);
        session.pendingSupportOrderId = undefined;
        session.lastUpdated = Date.now();
    }

    /**
     * Ends LIVE_CHAT mode for user session.
     */
    endLiveChat(jid: string): void {
        const session = this.sessions.get(jid);
        if (session) {
            session.step = "IDLE";
            session.liveChatOrderId = undefined;
            session.liveChatSilent = undefined;
            session.pendingSupportOrderId = undefined;
            session.lastUpdated = Date.now();
        }
    }

    /**
     * Finds active live chat session by order ID or phone number/JID.
     */
    findLiveChatUser(query?: string): { jid: string; session: UserSession } | undefined {
        const cleaned = query ? query.trim().toLowerCase().replace(/^#/, "") : "";
        for (const [jid, session] of this.sessions.entries()) {
            if (session.step === "LIVE_CHAT") {
                if (!cleaned) {
                    return { jid, session };
                }
                const phone = jid.replace(/[^0-9]/g, "");
                if (
                    session.liveChatOrderId?.toLowerCase() === cleaned ||
                    jid.toLowerCase().includes(cleaned) ||
                    phone.includes(cleaned)
                ) {
                    return { jid, session };
                }
            }
        }
        return undefined;
    }

    /**
     * Gets all users currently in LIVE_CHAT mode.
     */
    getAllActiveLiveChats(): Array<{ jid: string; orderId?: string }> {
        const list: Array<{ jid: string; orderId?: string }> = [];
        for (const [jid, session] of this.sessions.entries()) {
            if (session.step === "LIVE_CHAT") {
                list.push({
                    jid,
                    orderId: session.liveChatOrderId
                });
            }
        }
        return list;
    }

    private adminVoucherSessions = new Map<
        string,
        { step: StepStatus; draft: AdminVoucherDraft; chatJid?: string; lastUpdated: number }
    >();

    /**
     * Updates admin interactive voucher step and persists draft properties in isolated admin storage.
     */
    setAdminVoucherStep(
        jid: string,
        step: StepStatus,
        draft?: Partial<AdminVoucherDraft>,
        chatJid?: string
    ): void {
        const existing = this.adminVoucherSessions.get(jid);
        const sameChat =
            existing &&
            (chatJid === undefined || existing.chatJid === undefined || existing.chatJid === chatJid);
        const nextDraft: AdminVoucherDraft = {
            ...(sameChat ? existing.draft : {}),
            ...(draft || {})
        };
        this.adminVoucherSessions.set(jid, {
            step,
            draft: nextDraft,
            chatJid: chatJid ?? (sameChat ? existing.chatJid : undefined),
            lastUpdated: Date.now()
        });
    }

    /**
     * Gets the active admin voucher step, optionally scoped to chatJid.
     */
    getAdminVoucherStep(jid: string, chatJid?: string): StepStatus | undefined {
        const adminSession = this.adminVoucherSessions.get(jid);
        if (adminSession) {
            if (Date.now() - adminSession.lastUpdated > 300000) {
                this.adminVoucherSessions.delete(jid);
                return undefined;
            }
            if (chatJid !== undefined && adminSession.chatJid !== undefined && adminSession.chatJid !== chatJid) {
                return undefined;
            }
            return adminSession.step;
        }
        return undefined;
    }

    /**
     * Gets the active admin voucher draft if any, optionally scoped to chatJid.
     */
    getAdminVoucherDraft(jid: string, chatJid?: string): AdminVoucherDraft | undefined {
        const adminSession = this.adminVoucherSessions.get(jid);
        if (!adminSession) return undefined;
        if (Date.now() - adminSession.lastUpdated > 300000) {
            this.adminVoucherSessions.delete(jid);
            return undefined;
        }
        if (chatJid !== undefined && adminSession.chatJid !== undefined && adminSession.chatJid !== chatJid) {
            return undefined;
        }
        return adminSession.draft;
    }

    /**
     * Clears admin interactive voucher step and resets wizard state.
     */
    clearAdminVoucher(jid: string, chatJid?: string): void {
        const existing = this.adminVoucherSessions.get(jid);
        if (chatJid !== undefined && existing?.chatJid !== undefined && existing.chatJid !== chatJid) {
            return;
        }
        this.adminVoucherSessions.delete(jid);
        const current = this.sessions.get(jid);
        if (current && current.step.startsWith("ADMIN_AWAITING_VOUCHER_")) {
            current.step = "IDLE";
            current.adminVoucherDraft = undefined;
            current.lastUpdated = Date.now();
        }
    }

    private adminFeaturedSessions = new Map<
        string,
        { step: StepStatus; draft: AdminFeaturedDraft; chatJid?: string; lastUpdated: number }
    >();

    /**
     * Updates admin featured bundle wizard step and merges draft properties in isolated admin storage.
     */
    setAdminFeaturedStep(
        jid: string,
        step: StepStatus,
        draft?: Partial<AdminFeaturedDraft>,
        chatJid?: string
    ): void {
        const existing = this.adminFeaturedSessions.get(jid);
        const sameChat =
            existing &&
            (chatJid === undefined || existing.chatJid === undefined || existing.chatJid === chatJid);
        const nextDraft: AdminFeaturedDraft = {
            ...(sameChat ? existing.draft : {}),
            ...(draft || {})
        };
        this.adminFeaturedSessions.set(jid, {
            step,
            draft: nextDraft,
            chatJid: chatJid ?? (sameChat ? existing.chatJid : undefined),
            lastUpdated: Date.now()
        });
    }

    /**
     * Gets the active admin featured wizard step (5-minute TTL), optionally scoped to chatJid.
     */
    getAdminFeaturedStep(jid: string, chatJid?: string): StepStatus | undefined {
        const adminSession = this.adminFeaturedSessions.get(jid);
        if (adminSession) {
            if (Date.now() - adminSession.lastUpdated > 300000) {
                this.adminFeaturedSessions.delete(jid);
                return undefined;
            }
            if (chatJid !== undefined && adminSession.chatJid !== undefined && adminSession.chatJid !== chatJid) {
                return undefined;
            }
            return adminSession.step;
        }
        return undefined;
    }

    /**
     * Gets the active admin featured bundle draft if any, optionally scoped to chatJid.
     */
    getAdminFeaturedDraft(jid: string, chatJid?: string): AdminFeaturedDraft | undefined {
        const adminSession = this.adminFeaturedSessions.get(jid);
        if (!adminSession) return undefined;
        if (Date.now() - adminSession.lastUpdated > 300000) {
            this.adminFeaturedSessions.delete(jid);
            return undefined;
        }
        if (chatJid !== undefined && adminSession.chatJid !== undefined && adminSession.chatJid !== chatJid) {
            return undefined;
        }
        return adminSession.draft;
    }

    /**
     * Clears admin featured bundle wizard step and resets draft state.
     */
    clearAdminFeatured(jid: string, chatJid?: string): void {
        const existing = this.adminFeaturedSessions.get(jid);
        if (chatJid !== undefined && existing?.chatJid !== undefined && existing.chatJid !== chatJid) {
            return;
        }
        this.adminFeaturedSessions.delete(jid);
    }
}


