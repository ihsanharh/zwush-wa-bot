import type { BotContext } from "./message";
import { config } from "../config";
import { formatRupiah, t, type Language } from "../i18n";
import { extractPhoneNumber } from "../utils/messageUtils";
import {
    buildAdminAccountsButtons,
    buildAdminAccountsListMenu,
    buildAdminAccountPickerButtons,
    buildAdminAccountDetailButtons,
    buildAdminAccountDeleteConfirmButtons,
    buildAdminBalanceButtons,
    buildAdminMaintenanceButtons,
    buildAdminOrderFailureButtons,
    buildAdminPanelMenu,
    buildAdminPanelQuickReply,
    buildQuickReplyPayload,
    buildUserOrderFailureButtons
} from "../utils/interactiveBuilders";
import { handleAdminVoucherAction } from "./adminVouchers";
import { handleAdminFeaturedAction } from "./adminFeatured";

async function getOrderDetails(ctx: BotContext, orderId: string) {
    let buyerJid = "";
    let itemName = "Item";
    let gamertag = "-";
    let status = "";
    let failureReason = "";
    try {
        const orderInfo = await ctx.client.getOrderStatus(orderId);
        if (orderInfo) {
            buyerJid = orderInfo.platformUserId || "";
            itemName = orderInfo.itemName || itemName;
            gamertag = orderInfo.gamertag || gamertag;
            status = orderInfo.status || "";
            failureReason = orderInfo.failureReason || "";
        }
    } catch {}
    return { buyerJid, itemName, gamertag, status, failureReason };
}

async function checkReprocessEligibility(
    ctx: BotContext,
    remoteJid: string,
    orderId: string,
    status: string,
    mentions?: string[]
): Promise<boolean> {
    const upperStatus = (status || "").toUpperCase();
    if (upperStatus === "CANCELLED" || upperStatus === "EXPIRED" || upperStatus === "REFUNDED") {
        await ctx.sendText(remoteJid, t("admin.orderReprocessClosed", "id", { orderId, status }), mentions);
        return false;
    }
    if (upperStatus === "SUCCESS") {
        await ctx.sendText(remoteJid, t("admin.orderReprocessAlreadySuccess", "id", { orderId }), mentions);
        return false;
    }
    if (upperStatus === "PENDING_PAYMENT") {
        await ctx.sendText(remoteJid, t("admin.orderReprocessPendingPayment", "id", { orderId }), mentions);
        return false;
    }
    return true;
}

async function executeAdminOrderRetry(
    ctx: BotContext,
    remoteJid: string,
    orderId: string,
    senderTag: string,
    mentions?: string[]
): Promise<void> {
    if (typeof ctx.client.retryOrder === "function") {
        await ctx.client.retryOrder(orderId, { silent: true });
    } else if (typeof (ctx.client as any).reprocessOrder === "function") {
        await (ctx.client as any).reprocessOrder(orderId, { silent: true });
    }

    await ctx.sendText(
        remoteJid,
        t("admin.actionReprocessSuccess", "id", { orderId, senderTag }),
        mentions
    );
}

async function notifyFailureWithButtons(
    ctx: BotContext,
    remoteJid: string,
    orderId: string,
    errorMsg: string,
    mentions?: string[],
    buyerJid?: string,
    promptKey: string = "admin.actionQueueFailed"
): Promise<void> {
    try {
        const failPayload = buildAdminOrderFailureButtons(orderId, errorMsg, "id");
        const adminText = t(promptKey, "id", { orderId, error: errorMsg });
        await ctx.sendText(remoteJid, adminText, mentions);
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, failPayload);
        }
    } catch {
        await ctx.sendText(remoteJid, t("admin.actionPaidFailed", "id", { orderId, error: errorMsg }), mentions);
    }

    if (buyerJid) {
        try {
            const buyerLang = ctx.state.getLanguage(buyerJid);
            const userBtns = buildUserOrderFailureButtons(orderId, errorMsg, buyerLang);
            if (ctx.sendButtons) {
                await ctx.sendButtons(buyerJid, userBtns);
            } else {
                await ctx.sendText(buyerJid, userBtns.text);
            }
        } catch (buyerErr) {
            console.warn(`[adminAction] Failed to notify buyer ${buyerJid} on failure:`, buyerErr);
        }
    }
}

export async function handleAdminAction(
    remoteJid: string,
    actionId: string,
    effectiveSender: string,
    isGroup: boolean,
    _userLang: Language,
    ctx: BotContext
): Promise<boolean> {
    const mentions = isGroup && effectiveSender ? [effectiveSender] : undefined;
    const cleanSenderPhone = extractPhoneNumber(effectiveSender);
    const senderTag = cleanSenderPhone ? `@${cleanSenderPhone}` : "Admin";

    // Clear any active voucher or featured wizard state in this chat if navigating away to other admin actions
    if (
        ctx.state.clearAdminVoucher &&
        !actionId.startsWith("btn_admin_voucher_") &&
        !actionId.startsWith("admin_panel_voucher") &&
        actionId !== "admin_panel_discount"
    ) {
        ctx.state.clearAdminVoucher(effectiveSender, remoteJid);
    }
    if (
        ctx.state.clearAdminFeatured &&
        actionId !== "admin_panel_featured" &&
        !actionId.startsWith("btn_admin_featured_")
    ) {
        ctx.state.clearAdminFeatured(effectiveSender, remoteJid);
    }

    // 0. Admin Panel Main Drawer / Fallback
    if (actionId === "admin_panel" || actionId === "btn_admin_panel") {
        const isMaint = ctx.state.isMaintenanceMode();
        if (ctx.sendList) {
            try {
                await ctx.sendList(remoteJid, buildAdminPanelMenu(_userLang, isMaint));
                return true;
            } catch (err) {
                console.warn("[Admin Panel] sendList failed (e.g. group error 479), falling back to quick reply buttons:", err);
            }
        }
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, buildAdminPanelQuickReply(_userLang, isMaint));
        } else {
            const qr = buildAdminPanelQuickReply(_userLang, isMaint);
            await ctx.sendText(remoteJid, qr.text, mentions);
        }
        return true;
    }

    // 0.05 Admin Panel: More Controls (Page 1/2: Featured, Sync & Page 2)
    if (actionId === "admin_panel_more") {
        const text = t("admin.moreMenuPrompt", _userLang);
        const buttons = [
            { id: "admin_panel_featured", text: t("interactive.adminBtnFeatured", _userLang) },
            { id: "admin_panel_sync", text: t("interactive.adminBtnSync", _userLang) },
            { id: "admin_panel_more_2", text: t("interactive.adminBtnMoreControls2", _userLang) }
        ];
        const payload = buildQuickReplyPayload(text, buttons);
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, payload);
        } else {
            await ctx.sendText(remoteJid, text, mentions);
        }
        return true;
    }

    // 0.06 Admin Panel: More Controls (Page 2/2: Orders, Maintenance & Main Panel)
    if (actionId === "admin_panel_more_2") {
        const text = t("admin.moreMenu2Prompt", _userLang);
        const buttons = [
            { id: "admin_panel_orders", text: t("interactive.adminBtnOrders", _userLang) },
            { id: "admin_panel_maintenance", text: t("interactive.adminBtnMaintenance", _userLang) },
            { id: "btn_admin_panel", text: t("buttons.adminPanel", _userLang) }
        ];
        const payload = buildQuickReplyPayload(text, buttons);
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, payload);
        } else {
            await ctx.sendText(remoteJid, text, mentions);
        }
        return true;
    }

    // 0.07 Admin Panel: Featured Bundle Management & Setup Wizard
    if (actionId === "admin_panel_featured" || actionId.startsWith("btn_admin_featured_")) {
        return await handleAdminFeaturedAction(remoteJid, actionId, effectiveSender, isGroup, _userLang, ctx);
    }

    // 0.1 Admin Panel: Balance Summary (cached; live refresh uses unified sync below)
    if (actionId === "admin_panel_balance") {
        try {
            const res = await ctx.client.getBalance(false);
            const gamertag = res.bot.gamertag;
            const tokens = res.bot.tokens;
            const costumeTokens = res.bot.costumeTokens ?? 0;
            const botStatus = res.bot.status === "ONLINE"
                ? t("admin.balanceOnline", _userLang)
                : t("admin.balanceOffline", _userLang);
            const s = res.summary;

            let accountsSection = "";
            if (Array.isArray(res.accounts) && res.accounts.length > 0) {
                const activeCount = res.accounts.filter((a) => a.status === "ACTIVE").length;
                accountsSection += t("admin.balanceAccountsSummary", _userLang, {
                    activeCount,
                    totalCount: res.accounts.length
                });
                for (const acc of res.accounts) {
                    accountsSection += t("admin.balanceAccountRow", _userLang, {
                        gamertag: acc.gamertag,
                        tokens: acc.tokenBalance,
                        status: acc.status
                    });
                }
            } else {
                accountsSection = t("admin.balanceSingleFallback", _userLang, { gamertag });
            }

            const out = t("admin.balanceSummary", _userLang, {
                gamertag,
                botStatus,
                tokens,
                costumeTokens,
                accountsSection,
                todayCompleted: s.todayCompleted,
                todayRevenue: formatRupiah(s.todayRevenue),
                pendingPayment: s.pendingPayment,
                giftingQueue: s.giftingQueue,
                insufficientTokens: s.insufficientTokens,
                discountPercent: s.discountPercent,
                activeVouchers: s.activeVouchers,
                storeUpper: config.STORE_NAME.toUpperCase()
            });

            const buttonsPayload = buildAdminBalanceButtons(out, _userLang);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, buttonsPayload);
            } else {
                await ctx.sendText(remoteJid, out, mentions);
            }
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.balanceFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    async function sendAccountsMenu(accountsText: string, accounts: any[]): Promise<void> {
        if (!isGroup && accounts.length > 0 && ctx.sendList) {
            try {
                await ctx.sendList(remoteJid, buildAdminAccountsListMenu(accountsText, accounts, _userLang));
                return;
            } catch (err) {
                console.warn("[adminAction] Failed to send accounts list menu, falling back to buttons:", err);
            }
        }
        const payload = buildAdminAccountsButtons(accountsText, _userLang, accounts.length > 0);
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, payload);
        } else {
            await ctx.sendText(remoteJid, accountsText, mentions);
        }
    }

    // 0.15 Admin Panel: Gift Accounts Management
    if (actionId === "admin_panel_accounts") {
        try {
            const res = await ctx.client.getAccounts();
            let text = t("admin.accountsHeader", _userLang, {
                storeUpper: config.STORE_NAME.toUpperCase(),
                totalTokens: res.totalTokens,
                totalCostumeTokens: res.totalCostumeTokens ?? 0,
                count: res.accounts.length
            });

            if (res.accounts.length === 0) {
                text += t("admin.accountsEmpty", _userLang);
            } else {
                res.accounts.forEach((acc, idx) => {
                    text += t("admin.accountsItem", _userLang, {
                        idx: idx + 1,
                        gamertag: acc.gamertag,
                        tokens: acc.tokenBalance,
                        status: acc.status
                    });
                });
            }

            await sendAccountsMenu(text.trim(), res.accounts);
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountsLoadFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    if (actionId === "admin_account_add") {
        await ctx.sendText(remoteJid, t("admin.accountLoginStarting", _userLang), mentions);
        try {
            const res = await ctx.client.startAccountLogin(remoteJid);
            const prompt = t("admin.accountLoginPrompt", _userLang, {
                fullUrl: res.fullUrl,
                verificationUri: res.verificationUri,
                userCode: res.userCode
            });
            await ctx.sendText(remoteJid, prompt, mentions);
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountLoginStartFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    if (actionId === "admin_account_refresh_all") {
        await ctx.sendText(remoteJid, t("admin.accountRefreshStarting", _userLang), mentions);
        try {
            const res = await ctx.client.refreshAllAccounts();
            let text = t("admin.accountRefreshComplete", _userLang, {
                refreshed: res.refreshed,
                failed: res.failed
            });
            res.accounts.forEach((acc, idx) => {
                text += t("admin.accountsItem", _userLang, {
                    idx: idx + 1,
                    gamertag: acc.gamertag,
                    tokens: acc.tokenBalance,
                    status: acc.status
                });
            });
            await sendAccountsMenu(text.trim(), res.accounts);
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountRefreshFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    if (actionId.startsWith("admin_account_pick_page_")) {
        const page = parseInt(actionId.replace("admin_account_pick_page_", ""), 10) || 1;
        try {
            const res = await ctx.client.getAccounts();
            if (res.accounts.length === 0) {
                await sendAccountsMenu(t("admin.accountsEmpty", _userLang), []);
                return true;
            }
            const payload = buildAdminAccountPickerButtons(res.accounts, page, _userLang);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, payload);
            } else {
                await ctx.sendText(remoteJid, payload.text, mentions);
            }
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountsLoadFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    if (actionId.startsWith("admin_account_select_")) {
        const accountId = actionId.replace("admin_account_select_", "");
        try {
            const res = await ctx.client.getAccounts();
            const acc = res.accounts.find((a) => a.id === accountId);
            if (!acc) {
                await ctx.sendText(remoteJid, t("admin.accountNotFound", _userLang), mentions);
                return true;
            }
            const payload = buildAdminAccountDetailButtons(acc, _userLang);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, payload);
            } else {
                await ctx.sendText(remoteJid, payload.text, mentions);
            }
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountsLoadFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    if (actionId.startsWith("admin_account_refresh_") && actionId !== "admin_account_refresh_all") {
        const accountId = actionId.replace("admin_account_refresh_", "");
        await ctx.sendText(remoteJid, t("admin.accountSingleRefreshStarting", _userLang), mentions);
        try {
            const res = await ctx.client.refreshAccount(accountId);
            const acc = res.account;
            const successText = t("admin.accountSingleRefreshSuccess", _userLang, {
                gamertag: acc.gamertag,
                tokens: acc.tokenBalance,
                costumeTokens: acc.costumeTokens ?? 0,
                status: acc.status
            });
            const payload = buildAdminAccountDetailButtons(acc, _userLang, successText);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, payload);
            } else {
                await ctx.sendText(remoteJid, successText, mentions);
            }
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountSingleRefreshFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    if (actionId.startsWith("admin_account_delete_confirm_")) {
        const accountId = actionId.replace("admin_account_delete_confirm_", "");
        try {
            const res = await ctx.client.getAccounts();
            const acc = res.accounts.find((a) => a.id === accountId);
            if (!acc) {
                await ctx.sendText(remoteJid, t("admin.accountNotFound", _userLang), mentions);
                return true;
            }
            const payload = buildAdminAccountDeleteConfirmButtons(acc, _userLang);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, payload);
            } else {
                await ctx.sendText(remoteJid, payload.text, mentions);
            }
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountsLoadFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    if (actionId.startsWith("admin_account_delete_")) {
        const accountId = actionId.replace("admin_account_delete_", "");
        try {
            const res = await ctx.client.deleteAccount(accountId);
            const successText = t("admin.accountDeleteSuccess", _userLang, {
                gamertag: res.gamertag || accountId
            });
            const payload = buildQuickReplyPayload(successText, [
                { id: "admin_panel_accounts", text: t("buttons.accountBackToList", _userLang) },
                { id: "btn_admin_panel", text: t("buttons.adminPanel", _userLang) }
            ]);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, payload);
            } else {
                await ctx.sendText(remoteJid, successText, mentions);
            }
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.accountDeleteFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    // 0.2 Admin Panel: Maintenance Mode Menu & Toggles
    if (actionId === "admin_panel_maintenance") {
        const isMaint = ctx.state.isMaintenanceMode();
        const maintPayload = buildAdminMaintenanceButtons(isMaint, _userLang);
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, maintPayload);
        } else {
            await ctx.sendText(remoteJid, maintPayload.text, mentions);
        }
        return true;
    }

    if (actionId === "btn_admin_maint_on") {
        ctx.state.setMaintenanceMode(true);
        const notice = t("admin.maintenanceEnabled", _userLang, { store: config.STORE_NAME });
        await ctx.sendText(remoteJid, notice, mentions);
        const maintPayload = buildAdminMaintenanceButtons(true, _userLang);
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, maintPayload);
        }
        return true;
    }

    if (actionId === "btn_admin_maint_off") {
        ctx.state.setMaintenanceMode(false);
        const notice = t("admin.maintenanceDisabled", _userLang, { store: config.STORE_NAME });
        await ctx.sendText(remoteJid, notice, mentions);
        const maintPayload = buildAdminMaintenanceButtons(false, _userLang);
        if (ctx.sendButtons) {
            await ctx.sendButtons(remoteJid, maintPayload);
        }
        return true;
    }

    // 0.3 Admin Panel: Unified Token Balance & Catalog Sync
    if (actionId === "admin_panel_sync" || actionId === "btn_admin_balance_refresh") {
        try {
            await ctx.client.syncCatalog(remoteJid);
            const successMsg = t("admin.syncSuccess", _userLang);
            const payload = buildQuickReplyPayload(successMsg, [
                { id: "btn_admin_panel", text: t("buttons.adminPanel", _userLang) }
            ]);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, payload);
            } else {
                await ctx.sendText(remoteJid, successMsg, mentions);
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const failMsg = t("admin.syncFailed", _userLang, { message: msg });
            await ctx.sendText(remoteJid, failMsg, mentions);
        }
        return true;
    }

    // 0.4 Admin Panel: Order Monitoring
    if (actionId === "admin_panel_orders") {
        try {
            const res = await ctx.client.getBalance(false);
            const s = res.summary;
            const text = `${t("interactive.adminOrdersTitle", _userLang)}\n\n` +
                t("admin.ordersSummary", _userLang, {
                    todayCompleted: s.todayCompleted,
                    pendingPayment: s.pendingPayment,
                    giftingQueue: s.giftingQueue,
                    insufficientTokens: s.insufficientTokens
                });
            const payload = buildQuickReplyPayload(text, [
                { id: "btn_admin_panel", text: t("buttons.adminPanel", _userLang) }
            ]);
            if (ctx.sendButtons) {
                await ctx.sendButtons(remoteJid, payload);
            } else {
                await ctx.sendText(remoteJid, text, mentions);
            }
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.ordersLoadFailed", _userLang, { error: errMsg }), mentions);
        }
        return true;
    }

    // 0.5 Admin Panel: Vouchers & Discount Management
    if (
        actionId === "admin_panel_vouchers" ||
        actionId === "admin_panel_discount" ||
        actionId.startsWith("btn_admin_voucher_")
    ) {
        const handledVoucher = await handleAdminVoucherAction(
            remoteJid,
            actionId,
            effectiveSender,
            isGroup,
            _userLang,
            ctx
        );
        if (handledVoucher) return true;
    }

    // 1. Mark Paid
    if (actionId.startsWith("btn_admin_paid_") || actionId.startsWith("admin_paid_")) {
        const orderId = actionId.replace(/^(btn_)?admin_paid_/, "");
        try {
            const { buyerJid, itemName, gamertag, status } = await getOrderDetails(ctx, orderId);
            const upperStatus = (status || "").toUpperCase();

            if (upperStatus === "CANCELLED" || upperStatus === "EXPIRED" || upperStatus === "REFUNDED") {
                await ctx.sendText(
                    remoteJid,
                    t("admin.orderPaidClosed", "id", { orderId, status }),
                    mentions
                );
                return true;
            }

            if (upperStatus === "SUCCESS") {
                await ctx.sendText(
                    remoteJid,
                    t("admin.orderPaidAlreadySuccess", "id", { orderId }),
                    mentions
                );
                return true;
            }

            if (upperStatus === "QUEUED" || upperStatus === "PROCESSING") {
                await ctx.sendText(
                    remoteJid,
                    t("admin.orderPaidAlreadyProcessing", "id", { orderId, status }),
                    mentions
                );
                return true;
            }

            if (typeof ctx.client.markOrderAsPaid === "function") {
                await ctx.client.markOrderAsPaid(orderId);
            } else if (typeof (ctx.client as any).markOrderPaid === "function") {
                await (ctx.client as any).markOrderPaid(orderId);
            }

            if (ctx.adminLogger) {
                await ctx.adminLogger.updateOrderStatus(orderId, "QUEUED", {
                    itemName,
                    gamertag,
                    platformUserId: buyerJid
                });
            }

            await ctx.sendText(
                remoteJid,
                t("admin.actionPaidSuccess", "id", { orderId, senderTag }),
                mentions
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const lowerMsg = msg.toLowerCase();
            if (
                lowerMsg.includes("already") ||
                lowerMsg.includes("selesai") ||
                lowerMsg.includes("status") ||
                lowerMsg.includes("cancelled") ||
                lowerMsg.includes("expired")
            ) {
                await ctx.sendText(remoteJid, t("admin.orderPaidWarnFailed", "id", { error: msg }), mentions);
            } else {
                const { buyerJid } = await getOrderDetails(ctx, orderId);
                await notifyFailureWithButtons(ctx, remoteJid, orderId, msg, mentions, buyerJid, "admin.actionPaidFailed");
            }
        }
        return true;
    }

    // 2. Manual Done / Completed
    if (actionId.startsWith("btn_admin_done_") || actionId.startsWith("admin_done_")) {
        const orderId = actionId.replace(/^(btn_)?admin_done_/, "");
        try {
            const { buyerJid, itemName, gamertag, status } = await getOrderDetails(ctx, orderId);
            const upperStatus = (status || "").toUpperCase();

            if (upperStatus === "CANCELLED" || upperStatus === "EXPIRED" || upperStatus === "REFUNDED") {
                await ctx.sendText(
                    remoteJid,
                    t("admin.orderDoneClosed", "id", { orderId, status }),
                    mentions
                );
                return true;
            }

            if (upperStatus === "SUCCESS") {
                await ctx.sendText(
                    remoteJid,
                    t("admin.orderDoneAlreadySuccess", "id", { orderId }),
                    mentions
                );
                return true;
            }

            if (typeof ctx.client.manualCompleteOrder === "function") {
                await ctx.client.manualCompleteOrder(orderId);
            } else if (typeof (ctx.client as any).updateOrderStatus === "function") {
                await (ctx.client as any).updateOrderStatus(orderId, "COMPLETED");
            }

            if (ctx.adminLogger) {
                await ctx.adminLogger.updateOrderStatus(orderId, "SUCCESS", {
                    itemName,
                    gamertag,
                    platformUserId: buyerJid
                });
            }

            await ctx.sendText(
                remoteJid,
                t("admin.actionDoneSuccess", "id", { orderId, senderTag }),
                mentions
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.actionDoneFailed", "id", { orderId, error: msg }), mentions);
        }
        return true;
    }

    // 3. Reprocess / Retry Order
    if (actionId.startsWith("btn_admin_reprocess_") || actionId.startsWith("admin_reprocess_")) {
        const orderId = actionId.replace(/^(btn_)?admin_reprocess_/, "");
        try {
            const { buyerJid, status } = await getOrderDetails(ctx, orderId);
            if (!(await checkReprocessEligibility(ctx, remoteJid, orderId, status, mentions))) {
                return true;
            }

            await executeAdminOrderRetry(ctx, remoteJid, orderId, senderTag, mentions);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const { buyerJid } = await getOrderDetails(ctx, orderId);
            await notifyFailureWithButtons(ctx, remoteJid, orderId, msg, mentions, buyerJid, "admin.actionReprocessFailed");
        }
        return true;
    }

    // 3a. Force-Retry Order with Same Gamertag
    if (actionId.startsWith("btn_admin_retry_same_") || actionId.startsWith("admin_retry_same_")) {
        const orderId = actionId.replace(/^(btn_)?admin_retry_same_/, "");
        try {
            const { status } = await getOrderDetails(ctx, orderId);
            if (!(await checkReprocessEligibility(ctx, remoteJid, orderId, status, mentions))) {
                return true;
            }
            await executeAdminOrderRetry(ctx, remoteJid, orderId, senderTag, mentions);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const { buyerJid } = await getOrderDetails(ctx, orderId);
            await notifyFailureWithButtons(ctx, remoteJid, orderId, msg, mentions, buyerJid, "admin.actionReprocessFailed");
        }
        return true;
    }

    // 4. Cancel Order (Admin can cancel any order in any state, with optional custom reason)
    if (actionId.startsWith("btn_admin_cancel_") || actionId.startsWith("admin_cancel_")) {
        const rawPayload = actionId.replace(/^(btn_)?admin_cancel_/, "");
        const sepIdx = rawPayload.indexOf("::");
        const orderId = (sepIdx >= 0 ? rawPayload.slice(0, sepIdx) : rawPayload).trim();
        const customReason = sepIdx >= 0 ? rawPayload.slice(sepIdx + 2).trim() : "";
        const reason = customReason || "Cancelled by admin via WhatsApp";
        try {
            if (typeof ctx.client.cancelOrder === "function") {
                await ctx.client.cancelOrder(orderId, reason, { force: true });
            } else if (typeof (ctx.client as any).updateOrderStatus === "function") {
                await (ctx.client as any).updateOrderStatus(orderId, "REFUNDED");
            }

            await ctx.sendText(
                remoteJid,
                t("admin.actionCancelSuccess", "id", { orderId, senderTag }),
                mentions
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            await ctx.sendText(remoteJid, t("admin.actionCancelFailed", "id", { orderId, error: msg }), mentions);
        }
        return true;
    }

    // 4a. Mark Refunded (Admin marks paid failed/cancelled order as REFUNDED, with optional ::note)
    if (actionId.startsWith("btn_admin_refund_") || actionId.startsWith("admin_refund_")) {
        const rawPayload = actionId.replace(/^(btn_)?admin_refund_/, "");
        const sepIdx = rawPayload.indexOf("::");
        const orderId = (sepIdx >= 0 ? rawPayload.slice(0, sepIdx) : rawPayload).trim();
        const customNote = sepIdx >= 0 ? rawPayload.slice(sepIdx + 2).trim() : "";
        try {
            const { buyerJid, itemName, gamertag, status, totalNominal } = await (async () => {
                const details = await getOrderDetails(ctx, orderId);
                let totalNominal: number | undefined;
                if (ctx.client && typeof ctx.client.getOrderStatus === "function") {
                    try {
                        const ord = await ctx.client.getOrderStatus(orderId);
                        if (typeof ord?.totalNominal === "number") totalNominal = ord.totalNominal;
                    } catch {
                        // ignore
                    }
                }
                return { ...details, totalNominal };
            })();

            if ((status || "").toUpperCase() === "REFUNDED") {
                await ctx.sendText(
                    remoteJid,
                    t("admin.orderRefundAlreadyRefunded", "id", { orderId }),
                    mentions
                );
                return true;
            }

            let resData: any = null;
            if (typeof ctx.client.markOrderRefunded === "function") {
                resData = await ctx.client.markOrderRefunded(orderId, customNote || undefined, { silent: false });
            } else if (typeof (ctx.client as any).updateOrderStatus === "function") {
                resData = await (ctx.client as any).updateOrderStatus(orderId, "REFUNDED");
            }

            if (ctx.adminLogger) {
                await ctx.adminLogger.updateOrderStatus(orderId, "REFUNDED", {
                    itemName: resData?.itemName || itemName,
                    gamertag: resData?.gamertag || gamertag,
                    platformUserId: buyerJid,
                    totalNominal: resData?.totalNominal ?? totalNominal,
                    failureReason: customNote || resData?.refundNote || undefined,
                });
            }

            await ctx.sendText(
                remoteJid,
                t("admin.actionRefundSuccess", "id", { orderId, senderTag }),
                mentions
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const upperErr = msg.toUpperCase();
            if (upperErr.includes("ALREADY_REFUNDED") || msg.toLowerCase().includes("sudah ditandai refunded")) {
                await ctx.sendText(
                    remoteJid,
                    t("admin.orderRefundAlreadyRefunded", "id", { orderId }),
                    mentions
                );
            } else {
                await ctx.sendText(
                    remoteJid,
                    t("admin.actionRefundFailed", "id", { orderId, error: msg }),
                    mentions
                );
            }
        }
        return true;
    }

    // 5. Live Chat Solved
    if (actionId.startsWith("btn_admin_solved_") || actionId.startsWith("admin_solved_")) {
        const rawTarget = actionId.replace(/^(btn_)?admin_solved_/, "").trim();
        let matched = ctx.state.findLiveChatUser(rawTarget);

        if (!matched && rawTarget) {
            try {
                const cleanOrderId = rawTarget.replace(/^#/, "");
                const orderRes = await ctx.client.getOrderStatus(cleanOrderId);
                if (orderRes?.platformUserId) {
                    matched = { jid: orderRes.platformUserId, session: ctx.state.getSession(orderRes.platformUserId) };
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
        ctx.state.endLiveChat(targetJid);

        // Send closing message to customer
        const targetLang = ctx.state.getLanguage(targetJid);
        const buyerClosing = t("admin.solvedBuyerClosing", targetLang, { store: config.STORE_NAME });
        try {
            await ctx.sendText(targetJid, buyerClosing);
        } catch (err) {
            console.warn(`[adminAction] Failed to send closing text to ${targetJid}:`, err);
        }

        const cleanPhone = extractPhoneNumber(targetJid);
        await ctx.sendText(
            remoteJid,
            t("admin.ticketSolvedSummary", "id", { phone: cleanPhone, senderTag }),
            mentions
        );
        return true;
    }

    return false;
}
