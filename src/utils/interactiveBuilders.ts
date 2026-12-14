import fs from "node:fs";
import path from "node:path";
import { t, type Language } from "../i18n";
import { config } from "../config";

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
            : {})
    };
}
