import fs from "node:fs";
import path from "node:path";
import { proto } from "zapo-js";
import { formatRupiah, formatCurrency, t, type Language } from "../i18n";
import { config } from "../config";
import type { FeaturedBundleConfig, GiftAccountItem, VoucherItem } from "../types";

let cachedWelcomeBanner: Buffer | null | undefined = undefined;

function getWelcomeBannerImage(): Buffer | undefined {
    if (cachedWelcomeBanner !== undefined) {
        return cachedWelcomeBanner ?? undefined;
    }
    try {
        const bannerPath = path.resolve(import.meta.dir, "../assets/web-banner.png");
        cachedWelcomeBanner = fs.readFileSync(bannerPath);
        return cachedWelcomeBanner;
    } catch (err) {
        console.warn("[interactiveBuilders] Failed to load welcome banner:", err);
        cachedWelcomeBanner = null;
        return undefined;
    }
}

/**
 * Generic helper to construct interactive native flow quick reply messages.
 */
export function buildQuickReplyPayload(
    text: string,
    buttons: Array<{ id: string; text: string }>,
    options?: { footer?: string; header?: any }
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const interactiveMessage: any = {
        body: { text },
        nativeFlowMessage: {
            messageVersion: 1,
            buttons: buttons.map((btn) => ({
                name: "quick_reply",
                buttonParamsJson: JSON.stringify({
                    display_text: btn.text,
                    id: btn.id
                })
            }))
        }
    };
    if (options?.footer) {
        interactiveMessage.footer = { text: options.footer };
    }
    if (options?.header) {
        interactiveMessage.header = options.header;
    }
    return {
        interactiveMessage,
        text,
        buttons
    };
}

/**
 * Builds Quick Action Buttons for New Orders in Admin Log Group (Paid & Done)
 */
export function buildAdminOrderActionButtons(
    orderId: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const text = t("interactive.adminOrderActionPrompt", lang, { orderId });
    const buttons = [
        { id: `btn_admin_paid_${orderId}`, text: t("buttons.markPaid", lang) },
        { id: `btn_admin_done_${orderId}`, text: t("buttons.markCompleted", lang) },
        { id: `btn_admin_cancel_${orderId}`, text: t("buttons.cancel", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Quick Retry & Cancel Buttons for Failed or Held Orders in Admin Log Group
 */
export function buildAdminOrderFailureButtons(
    orderId: string,
    failureReason?: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const reason = failureReason || t("interactive.defaultAdminFailureReason", lang);
    const text = t("interactive.adminOrderFailurePrompt", lang, { orderId, reason });
    const buttons = [
        { id: `btn_admin_reprocess_${orderId}`, text: t("buttons.retry", lang) },
        { id: `btn_admin_cancel_${orderId}`, text: t("buttons.cancel", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Mark Refunded action button for ZwushLogs when a buyer requests a refund.
 */
export function buildAdminOrderRefundButtons(
    orderId: string,
    info: {
        itemName?: string;
        gamertag?: string;
        totalNominal?: number;
        source?: string;
        reason?: string;
    } = {},
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const totalFormatted =
        typeof info.totalNominal === "number" && info.totalNominal > 0
            ? formatRupiah(info.totalNominal)
            : "Rp -";
    const text = t("interactive.adminOrderRefundPrompt", lang, {
        orderId,
        itemName: info.itemName || "-",
        gamertag: info.gamertag || "-",
        totalFormatted,
        source: info.source || "Web",
        reason: info.reason || "-"
    });
    return buildQuickReplyPayload(text, [
        { id: `btn_admin_refund_${orderId}`, text: t("buttons.markRefunded", lang) }
    ]);
}

/**
 * Builds Mark Refunded action button for ZwushLogs when a paid order is cancelled.
 */
export function buildAdminPaidCancelRefundButtons(
    orderId: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const text = t("interactive.adminOrderPaidCancelRefundPrompt", lang, { orderId });
    return buildQuickReplyPayload(text, [
        { id: `btn_admin_refund_${orderId}`, text: t("buttons.markRefunded", lang) }
    ]);
}

/**
 * Builds Follow-up Error & Live Chat Support Button for Buyer
 */
export function buildUserOrderFailureButtons(
    orderId: string,
    failureReason?: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const reason = failureReason || t("interactive.defaultFailureReason", lang);
    const text = t("interactive.userOrderFailurePrompt", lang, { orderId, reason });
    const buttons = [
        { id: `btn_start_livechat_${orderId}`, text: t("buttons.startLiveChat", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Live Chat Ticket Solved Button for Admin Group
 */
export function buildAdminSupportSolvedButtons(
    target: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const text = t("interactive.adminSupportSolvedPrompt", lang);
    const buttons = [
        { id: `btn_admin_solved_${target}`, text: t("buttons.solved", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Interactive Admin Panel List Menu (Drawer) for Admin Group
 */
export function buildAdminPanelMenu(
    lang: Language = "id",
    isMaintenanceOn = false
): { listMessage: any } {
    const store = config.STORE_NAME;
    const title = t("interactive.adminPanelTitle", lang, { store });
    const description = t("interactive.adminPanelDesc", lang, { store });
    const buttonText = t("interactive.adminPanelBtn", lang);
    const maintStatus = isMaintenanceOn
        ? t("interactive.adminMaintListOn", lang)
        : t("interactive.adminMaintListOff", lang);

    return {
        listMessage: {
            title,
            description,
            buttonText,
            footerText: t("interactive.footerAdminControl", lang),
            listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
            sections: [
                {
                    title: t("interactive.adminSectionBotStatus", lang),
                    rows: [
                        {
                            rowId: "admin_panel_balance",
                            title: t("interactive.adminBtnBalance", lang),
                            description: t("interactive.adminDescBalance", lang)
                        },
                        {
                            rowId: "admin_panel_accounts",
                            title: t("interactive.adminBtnAccounts", lang),
                            description: t("interactive.adminDescAccounts", lang)
                        },
                        {
                            rowId: "admin_panel_maintenance",
                            title: t("interactive.adminBtnMaintenance", lang),
                            description: t("interactive.adminDescMaintenance", lang, { maintStatus })
                        },
                        {
                            rowId: "admin_panel_sync",
                            title: t("interactive.adminBtnSync", lang),
                            description: t("interactive.adminDescSync", lang)
                        }
                    ]
                },
                {
                    title: t("interactive.adminSectionStoreMgmt", lang),
                    rows: [
                        {
                            rowId: "admin_panel_orders",
                            title: t("interactive.adminBtnOrders", lang),
                            description: t("interactive.adminDescOrders", lang)
                        },
                        {
                            rowId: "admin_panel_vouchers",
                            title: t("interactive.adminBtnVoucher", lang),
                            description: t("interactive.adminDescVoucher", lang)
                        },
                        {
                            rowId: "admin_panel_discount",
                            title: t("interactive.adminBtnGlobalDiscount", lang),
                            description: t("interactive.adminDescGlobalDiscount", lang)
                        },
                        {
                            rowId: "admin_panel_featured",
                            title: t("interactive.adminBtnFeatured", lang),
                            description: t("interactive.adminDescFeatured", lang)
                        }
                    ]
                }
            ]
        }
    };
}

/**
 * Builds Quick Reply Buttons for Admin Panel fallback
 */
export function buildAdminPanelQuickReply(
    lang: Language = "id",
    isMaintenanceOn = false
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const maintStatus = isMaintenanceOn
        ? t("interactive.adminQuickReplyMaintOn", lang)
        : t("interactive.adminQuickReplyMaintOff", lang);
    const text = t("interactive.adminQuickReplyText", lang, { maintStatus });
    const buttons = [
        { id: "admin_panel_balance", text: t("interactive.adminBtnBalance", lang) },
        { id: "admin_panel_vouchers", text: t("interactive.adminBtnManageVouchers", lang) },
        { id: "admin_panel_more", text: t("interactive.adminBtnMoreControls", lang) }
    ];
    return buildQuickReplyPayload(text, buttons, { footer: t("interactive.footerAdminPanel", lang) });
}

/**
 * Builds Maintenance Mode Interactive Controls (Toggle Buttons)
 */
export function buildAdminMaintenanceButtons(
    isMaintenanceOn: boolean,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const store = config.STORE_NAME;
    const statusText = isMaintenanceOn
        ? t("interactive.maintStatusActive", lang)
        : t("interactive.maintStatusInactive", lang);
    const text = t("admin.maintenanceStatus", lang, { storeUpper: store.toUpperCase(), status: statusText });
    const buttons = [
        { id: isMaintenanceOn ? "btn_admin_maint_off" : "btn_admin_maint_on", text: isMaintenanceOn ? t("buttons.maintOff", lang) : t("buttons.maintOn", lang) },
        { id: "btn_admin_panel", text: t("buttons.adminPanel", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Balance Summary Action Buttons (Refresh + Back to Panel)
 */
export function buildAdminBalanceButtons(
    balanceText: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const buttons = [
        { id: "btn_admin_balance_refresh", text: t("buttons.refreshBalance", lang) },
        { id: "admin_panel_accounts", text: t("buttons.accountsManage", lang) },
        { id: "btn_admin_panel", text: t("buttons.adminPanel", lang) }
    ];
    return buildQuickReplyPayload(balanceText, buttons);
}

/**
 * Builds Gift Accounts Action Buttons (Add Account, Refresh All, Back to Panel)
 */
export function buildAdminAccountsButtons(
    accountsText: string,
    lang: Language = "id",
    hasAccounts = false
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const buttons = hasAccounts
        ? [
              { id: "admin_account_pick_page_1", text: t("buttons.accountsSelectOne", lang) },
              { id: "admin_account_refresh_all", text: t("buttons.accountsRefreshAll", lang) },
              { id: "admin_account_add", text: t("buttons.accountsAdd", lang) }
          ]
        : [
              { id: "admin_account_add", text: t("buttons.accountsAdd", lang) },
              { id: "admin_account_refresh_all", text: t("buttons.accountsRefreshAll", lang) },
              { id: "btn_admin_panel", text: t("buttons.adminPanel", lang) }
          ];
    return buildQuickReplyPayload(accountsText, buttons);
}

/**
 * Builds paginated Quick-Reply Account Picker (2 accounts per page + navigation) for WhatsApp groups.
 */
export function buildAdminAccountPickerButtons(
    accounts: GiftAccountItem[],
    page = 1,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const pageSize = 2;
    const totalPages = Math.max(1, Math.ceil(accounts.length / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (safePage - 1) * pageSize;
    const pageItems = accounts.slice(startIdx, startIdx + pageSize);

    let list = "";
    pageItems.forEach((acc, i) => {
        list += t("admin.accountsItem", lang, {
            idx: startIdx + i + 1,
            gamertag: acc.gamertag,
            tokens: acc.tokenBalance,
            status: acc.status
        });
    });

    const text = t("admin.accountPickerHeader", lang, {
        page: safePage,
        totalPages,
        list
    });

    const buttons: Array<{ id: string; text: string }> = pageItems.map((acc) => ({
        id: `admin_account_select_${acc.id}`,
        text: acc.gamertag.slice(0, 20)
    }));

    if (safePage < totalPages) {
        buttons.push({
            id: `admin_account_pick_page_${safePage + 1}`,
            text: t("buttons.accountsNextPage", lang, { next: safePage + 1, total: totalPages })
        });
    } else {
        buttons.push({
            id: "admin_panel_accounts",
            text: t("buttons.accountBackToList", lang)
        });
    }

    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Admin Accounts interactive List Menu with quick actions and per-account selection rows.
 */
export function buildAdminAccountsListMenu(
    accountsText: string,
    accounts: GiftAccountItem[],
    lang: Language = "id"
): { listMessage: any } {
    const sections: Array<{
        title: string;
        rows: Array<{ rowId: string; title: string; description: string }>;
    }> = [
        {
            title: t("admin.accountsSectionActions", lang),
            rows: [
                {
                    rowId: "admin_account_add",
                    title: t("buttons.accountsAdd", lang),
                    description: ""
                },
                {
                    rowId: "admin_account_refresh_all",
                    title: t("buttons.accountsRefreshAll", lang),
                    description: ""
                },
                {
                    rowId: "btn_admin_panel",
                    title: t("buttons.adminPanel", lang),
                    description: ""
                }
            ]
        }
    ];

    const listTitle = t("admin.accountsSectionList", lang);
    for (let i = 0; i < accounts.length; i += 10) {
        const chunk = accounts.slice(i, i + 10);
        sections.push({
            title: accounts.length > 10 ? `${listTitle} (${i + 1}-${i + chunk.length})` : listTitle,
            rows: chunk.map((acc) => ({
                rowId: `admin_account_select_${acc.id}`,
                title: acc.gamertag,
                description: t("admin.accountRowDesc", lang, {
                    tokens: acc.tokenBalance,
                    costumeTokens: acc.costumeTokens ?? 0,
                    status: acc.status
                })
            }))
        });
    }

    return {
        listMessage: {
            title: t("admin.accountsListBtn", lang),
            description: accountsText,
            buttonText: t("admin.accountsListBtn", lang),
            footerText: t("interactive.footerAdminControl", lang),
            listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
            sections
        }
    };
}

/**
 * Builds per-account quick-reply action buttons (Refresh Account, Remove Account, Accounts List).
 */
export function buildAdminAccountDetailButtons(
    acc: GiftAccountItem,
    lang: Language = "id",
    customText?: string
) {
    const body =
        customText ||
        t("admin.accountDetail", lang, {
            gamertag: acc.gamertag,
            tokens: acc.tokenBalance,
            costumeTokens: acc.costumeTokens ?? 0,
            status: acc.status
        });
    return buildQuickReplyPayload(body, [
        { id: `admin_account_refresh_${acc.id}`, text: t("buttons.accountRefreshOne", lang) },
        { id: `admin_account_delete_confirm_${acc.id}`, text: t("buttons.accountRemove", lang) },
        { id: "admin_panel_accounts", text: t("buttons.accountBackToList", lang) }
    ]);
}

/**
 * Builds confirmation buttons before deleting a gifting account.
 */
export function buildAdminAccountDeleteConfirmButtons(
    acc: GiftAccountItem,
    lang: Language = "id"
) {
    const body = t("admin.accountDeleteConfirm", lang, { gamertag: acc.gamertag });
    return buildQuickReplyPayload(body, [
        { id: `admin_account_delete_${acc.id}`, text: t("buttons.accountRemoveConfirm", lang) },
        { id: `admin_account_select_${acc.id}`, text: t("buttons.cancel", lang) }
    ]);
}

/**
 * Builds Customer Support Welcome Buttons (Open Website cta_url, Live Chat, Switch Language) with Website Banner Header
 */
export function buildWelcomeButtons(lang: Language = "id"): {
    interactiveMessage: any;
    text: string;
    buttons: Array<{ id: string; text: string }>;
    headerImage?: Buffer;
    headerImageMimetype?: string;
} {
    const bodyText = t("greeting", lang);
    const quickReplyButtons = [
        { id: "btn_start_livechat", text: t("buttons.startLiveChat", lang) },
        { id: "act_switch_lang", text: t("buttons.switchLang", lang) }
    ];
    const interactiveMessage: any = {
        body: { text: bodyText },
        footer: { text: t("interactive.footerSupport", lang) },
        nativeFlowMessage: {
            messageVersion: 1,
            buttons: [
                {
                    name: "cta_url",
                    buttonParamsJson: JSON.stringify({
                        display_text: t("buttons.openWebsite", lang),
                        url: config.STORE_URL,
                        merchant_url: config.STORE_URL
                    })
                },
                ...quickReplyButtons.map((btn) => ({
                    name: "quick_reply",
                    buttonParamsJson: JSON.stringify({
                        display_text: btn.text,
                        id: btn.id
                    })
                }))
            ]
        }
    };
    const headerImage = getWelcomeBannerImage();
    return {
        interactiveMessage,
        text: bodyText,
        buttons: quickReplyButtons,
        ...(headerImage
            ? { headerImage, headerImageMimetype: "image/png" }
            : {}),
    };
}

/**
 * Builds Voucher Management Overview Menu (List, Buat, Kembali)
 */
export function buildAdminVouchersOverview(
    discountPercent: number,
    activeVouchers: number,
    totalVouchers: number,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const text = t("adminVoucher.overview", lang, {
        discountPercent,
        activeVouchers,
        totalVouchers
    });
    const buttons = [
        { id: "btn_admin_voucher_list", text: t("adminVoucher.btnList", lang) },
        { id: "btn_admin_voucher_create", text: t("adminVoucher.btnCreate", lang) },
        { id: "btn_admin_voucher_global_discount", text: t("adminVoucher.btnGlobalDiscount", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Voucher List Display with Management Hint & Quick Action Buttons
 */
export function buildAdminVoucherListMessage(
    vouchers: VoucherItem[],
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    let text = t("adminVoucher.listHeader", lang);

    if (vouchers.length === 0) {
        text += t("adminVoucher.listEmpty", lang);
    } else {
        vouchers.slice(0, 15).forEach((v, idx) => {
            const statusBadge = v.active
                ? t("adminVoucher.statusActive", lang)
                : t("adminVoucher.statusInactive", lang);
            const discountStr = v.discountType === "PERCENT"
                ? `${v.discountValue}%`
                : `Rp ${v.discountValue.toLocaleString("id-ID")}`;
            const maxUsesStr = v.maxUses !== null ? `${v.maxUses}` : t("adminVoucher.unlimitedInfinite", lang);
            text += t("adminVoucher.listItem", lang, {
                idx: idx + 1,
                code: v.code,
                statusBadge,
                discountStr,
                usedCount: v.usedCount,
                maxUsesStr
            });
        });
        text += t("adminVoucher.listHint", lang, { sampleCode: vouchers[0]?.code || "HEMAT10" });
    }

    const buttons = [
        { id: "btn_admin_voucher_create", text: t("adminVoucher.btnCreateNew", lang) },
        { id: "btn_admin_voucher_list", text: t("adminVoucher.btnRefresh", lang) },
        { id: "btn_admin_panel", text: t("buttons.adminPanel", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Individual Voucher Detail Card with Action Buttons
 */
export function buildAdminVoucherDetailCard(
    voucher: VoucherItem,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const statusText = voucher.active
        ? t("adminVoucher.statusActive", lang)
        : t("adminVoucher.statusInactive", lang);
    const discountStr = voucher.discountType === "PERCENT"
        ? `${voucher.discountValue}%`
        : `Rp ${voucher.discountValue.toLocaleString("id-ID")}`;
    const maxUsesStr = voucher.maxUses !== null
        ? t("adminVoucher.usesSuffix", lang, { count: voucher.maxUses })
        : t("adminVoucher.unlimited", lang);
    const expiredStr = voucher.expiresAt
        ? new Date(voucher.expiresAt).toLocaleDateString(lang === "en" ? "en-US" : "id-ID")
        : t("adminVoucher.unlimited", lang);

    const text = t("adminVoucher.detailCard", lang, {
        code: voucher.code,
        statusText,
        discountStr,
        usedCount: voucher.usedCount,
        maxUsesStr,
        expiredStr
    });

    const toggleText = voucher.active
        ? t("adminVoucher.btnToggleDeactivate", lang)
        : t("adminVoucher.btnToggleActivate", lang);
    const buttons = [
        { id: `btn_admin_voucher_toggle_${voucher.code}`, text: toggleText },
        { id: `btn_admin_voucher_edit_menu_${voucher.code}`, text: t("adminVoucher.btnEdit", lang) },
        { id: `btn_admin_voucher_del_confirm_${voucher.code}`, text: t("adminVoucher.btnDeletePermanent", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Voucher Edit Menu Buttons (Edit Diskon vs Edit Kuota)
 */
export function buildAdminVoucherEditMenu(
    code: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const text = t("adminVoucher.editMenu", lang, { code });
    const buttons = [
        { id: `btn_admin_voucher_edit_val_${code}`, text: t("adminVoucher.btnEditValue", lang) },
        { id: `btn_admin_voucher_edit_max_${code}`, text: t("adminVoucher.btnEditMaxUses", lang) },
        { id: "btn_admin_voucher_cancel", text: t("adminVoucher.btnCancel", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds Voucher Delete Confirmation Card
 */
export function buildAdminVoucherDeleteConfirm(
    code: string,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    const text = t("adminVoucher.deleteConfirm", lang, { code });
    const buttons = [
        { id: `btn_admin_voucher_del_exec_${code}`, text: t("adminVoucher.btnConfirmDelete", lang) },
        { id: "btn_admin_voucher_cancel", text: t("adminVoucher.btnCancel", lang) }
    ];
    return buildQuickReplyPayload(text, buttons);
}

/**
 * Builds the buyer-facing (or admin preview) Featured Bundle interactive card.
 */
export function buildFeaturedBundleCard(
    featured: FeaturedBundleConfig,
    lang: Language = "id",
    currency: string = "IDR",
    headerImage?: Buffer,
    headerImageMimetype?: string,
    options?: { isPreview?: boolean }
): {
    interactiveMessage: any;
    text: string;
    buttons: Array<{ id: string; text: string }>;
    headerImage?: Buffer;
    headerImageMimetype?: string;
} {
    const item = featured.item;
    if (!item) {
        throw new Error("Cannot build featured bundle card without item details");
    }

    const cur = (currency || item.currency || "IDR").toUpperCase();
    const displayPrice = item.displayPrice ?? item.rupiahPrice;
    const originalPrice = item.originalPrice;
    const discountPercent = item.discountPercent ?? 0;

    const priceLine =
        discountPercent > 0 && originalPrice > displayPrice
            ? t("featured.priceLineWithDiscount", lang, {
                  itemName: item.name,
                  price: formatCurrency(displayPrice, cur),
                  originalPrice: formatCurrency(originalPrice, cur),
                  discountPercent
              })
            : t("featured.priceLineNoDiscount", lang, {
                  itemName: item.name,
                  price: formatCurrency(displayPrice, cur)
              });

    const customMessage = (featured.customMessage || "").trim();
    const text = customMessage ? `${customMessage}\n\n${priceLine}` : priceLine;

    const buttons = [
        {
            id: options?.isPreview ? "btn_admin_featured_noop" : `btn_featured_buy_${item.id}`,
            text: t("buttons.featuredBuyNow", lang)
        }
    ];

    const payload = buildQuickReplyPayload(text, buttons, {
        footer: t("interactive.footerFeatured", lang)
    });

    return {
        ...payload,
        headerImage,
        headerImageMimetype
    };
}

/**
 * Builds Admin Featured Bundle Overview Card (Setup / Enable-Disable / Edit / Preview).
 */
export function buildAdminFeaturedOverviewCard(
    featured: FeaturedBundleConfig,
    lang: Language = "id"
): { interactiveMessage: any; text: string; buttons: Array<{ id: string; text: string }> } {
    if (!featured.configured) {
        const text = t("adminFeatured.overviewNotConfigured", lang);
        const buttons = [
            { id: "btn_admin_featured_setup", text: t("adminFeatured.btnSetup", lang) },
            { id: "btn_admin_panel", text: t("buttons.adminPanel", lang) }
        ];
        return buildQuickReplyPayload(text, buttons);
    }

    const statusText = featured.enabled
        ? t("adminFeatured.statusOn", lang)
        : t("adminFeatured.statusOff", lang);

    let warningLine = "";
    if (featured.unavailableReason === "IMAGE_MISSING") {
        warningLine = t("adminFeatured.statusImageMissingWarning", lang);
    } else if (!featured.available) {
        warningLine = t("adminFeatured.statusItemUnavailableWarning", lang);
    }

    const priceSuffix = featured.item ? ` (${formatRupiah(featured.item.rupiahPrice)})` : "";
    const rawMsg = (featured.customMessage || "").trim().replace(/\s+/g, " ");
    const messagePreview = rawMsg.length > 120 ? `${rawMsg.slice(0, 117)}...` : rawMsg;

    const text = t("adminFeatured.overviewConfigured", lang, {
        statusText,
        warningLine,
        itemName: featured.itemName || "-",
        priceSuffix,
        messagePreview: messagePreview || "-"
    });

    const buttons = [
        {
            id: featured.enabled ? "btn_admin_featured_toggle_off" : "btn_admin_featured_toggle_on",
            text: featured.enabled ? t("adminFeatured.btnDisable", lang) : t("adminFeatured.btnEnable", lang)
        },
        { id: "btn_admin_featured_setup", text: t("adminFeatured.btnEdit", lang) },
        { id: "btn_admin_featured_preview", text: t("adminFeatured.btnPreview", lang) }
    ];

    return buildQuickReplyPayload(text, buttons);
}


