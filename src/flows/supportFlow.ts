import type { BotContext } from "../handlers/message";
import { t, type Language } from "../i18n";
import { config } from "../config";
import { extractPhoneNumber } from "../utils/messageUtils";

export function isLiveChatActive(remoteJid: string, ctx: BotContext): boolean {
    const session = ctx.state.getSession(remoteJid);
    return session.step === "LIVE_CHAT";
}

export function isAwaitingSupportConfirmation(remoteJid: string, ctx: BotContext): boolean {
    const session = ctx.state.getSession(remoteJid);
    return session.step === "AWAITING_SUPPORT_CONFIRMATION";
}

export async function startUserLiveChat(
    remoteJid: string,
    ctx: BotContext,
    userLang: Language,
    orderId?: string,
    reason?: string,
    effectiveSender?: string
): Promise<void> {
    const session = ctx.state.getSession(remoteJid);
    const targetOrderId = orderId || session.pendingSupportOrderId;
    ctx.state.startLiveChat(remoteJid, targetOrderId, { silent: false });

    const activeLiveMsg = t("support.activeLiveMsg", userLang, { store: config.STORE_NAME });
    await ctx.sendText(remoteJid, activeLiveMsg);

    if (ctx.adminLogger) {
        await ctx.adminLogger.notifySupportRequest({
            orderId: targetOrderId,
            platformUserId: effectiveSender || remoteJid,
            reason: reason || t("support.reasonCustomerStarted", userLang)
        });
    }
}

/**
 * Activates LIVE_CHAT silently when an admin replies manually from the bot's WhatsApp.
 * Sends NO message to the customer; only notifies the Admin Group with the Solved button.
 */
export async function startSilentAdminLiveChat(
    remoteJid: string,
    ctx: BotContext,
    orderId?: string
): Promise<void> {
    const session = ctx.state.getSession(remoteJid);
    const targetOrderId = orderId || session.pendingSupportOrderId;
    ctx.state.startLiveChat(remoteJid, targetOrderId, { silent: true });

    if (ctx.adminLogger) {
        await ctx.adminLogger.notifySupportRequest({
            orderId: targetOrderId,
            platformUserId: remoteJid,
            reason: t("support.reasonAdminManualReply", "id")
        });
    }
}

export async function handleSupportConfirmation(
    remoteJid: string,
    text: string,
    ctx: BotContext,
    userLang: Language,
    effectiveSender?: string
): Promise<boolean> {
    const session = ctx.state.getSession(remoteJid);
    if (session.step !== "AWAITING_SUPPORT_CONFIRMATION") {
        return false;
    }

    const trimmed = text.trim();

    const isYes =
        trimmed === "btn_support_confirm" ||
        trimmed === "btn_start_livechat" ||
        trimmed.startsWith("btn_start_livechat_");

    const isCancel =
        trimmed === "btn_support_cancel" ||
        trimmed === "btn_cancel_order";

    if (isYes) {
        const orderIdMatch = trimmed.startsWith("btn_start_livechat_")
            ? trimmed.replace("btn_start_livechat_", "")
            : session.pendingSupportOrderId;
        await startUserLiveChat(remoteJid, ctx, userLang, orderIdMatch, undefined, effectiveSender);
        return true;
    }

    if (isCancel) {
        ctx.state.cancelSupportConsent(remoteJid);
        const cancelNotice = t("support.cancelledNotice", userLang, { storeUrl: config.STORE_URL });
        await ctx.sendText(remoteJid, cancelNotice);
        return true;
    }

    // Zero-Text Policy: ignore free-form manual text; user must interact via buttons
    return true;
}

/**
 * Resolves an active live chat ticket when an admin taps Solved in the admin group.
 */
export async function resolveSupportTicket(
    remoteJid: string,
    actionId: string,
    effectiveSender: string,
    isGroup: boolean,
    ctx: BotContext
): Promise<boolean> {
    const mentions = isGroup && effectiveSender ? [effectiveSender] : undefined;
    const cleanSenderPhone = extractPhoneNumber(effectiveSender);
    const senderTag = cleanSenderPhone ? `@${cleanSenderPhone}` : "Admin";
    const rawTarget = actionId.replace(/^(btn_)?admin_solved_/, "").trim();

    let matched = ctx.state.findLiveChatUser(rawTarget);

    if (!matched && rawTarget && ctx.client?.getOrderStatus) {
        try {
            const cleanOrderId = rawTarget.replace(/^#/, "");
            const orderRes = await ctx.client.getOrderStatus(cleanOrderId);
            if (orderRes?.platformUserId) {
                matched = {
                    jid: orderRes.platformUserId,
                    session: ctx.state.getSession(orderRes.platformUserId)
                };
            }
        } catch {
            // ignore
        }
    }

    if (!matched && !rawTarget) {
        const activeList = ctx.state.getAllActiveLiveChats();
        if (activeList.length === 1 && activeList[0]) {
            matched = { jid: activeList[0].jid, session: ctx.state.getSession(activeList[0].jid) };
        }
    }

    if (!matched) {
        await ctx.sendText(remoteJid, t("admin.ticketSolvedNotFound", "id", { target: rawTarget }), mentions);
        return true;
    }

    const targetJid = matched.jid;
    const wasSilent = Boolean(matched.session.liveChatSilent);
    ctx.state.endLiveChat(targetJid);

    if (!wasSilent) {
        const targetLang = ctx.state.getLanguage(targetJid);
        const buyerClosing = t("admin.solvedBuyerClosing", targetLang, { store: config.STORE_NAME });
        try {
            await ctx.sendText(targetJid, buyerClosing);
        } catch (err) {
            console.warn(`[supportFlow] Failed to send closing text to ${targetJid}:`, err);
        }
    }

    const cleanPhone = extractPhoneNumber(targetJid);
    const summaryKey = wasSilent ? "admin.ticketSolvedSummarySilent" : "admin.ticketSolvedSummary";
    await ctx.sendText(
        remoteJid,
        t(summaryKey, "id", { phone: cleanPhone, senderTag }),
        mentions
    );
    return true;
}
