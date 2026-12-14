import { describe, expect, it } from "bun:test";
import {
    buildUserOrderFailureButtons,
    buildAdminSupportSolvedButtons,
    buildWelcomeButtons
} from "../src/utils/interactiveBuilders";

describe("interactiveBuilders", () => {
    it("should build user order failure buttons with live chat button", () => {
        const payload = buildUserOrderFailureButtons("ORD-12345", "Gibot error", "id");
        const buttons = payload.interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons.length).toBe(1);
        const p0 = JSON.parse(buttons[0].buttonParamsJson);
        expect(p0.id).toBe("btn_start_livechat_ORD-12345");
        expect(p0.display_text).toContain("Mulai Live Chat");
        expect(payload.text).toContain("ORD-12345");
    });

    it("should build admin support solved button", () => {
        const payload = buildAdminSupportSolvedButtons("628123456789@s.whatsapp.net", "id");
        const buttons = payload.interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons.length).toBe(1);
        const p0 = JSON.parse(buttons[0].buttonParamsJson);
        expect(p0.id).toBe("btn_admin_solved_628123456789@s.whatsapp.net");
        expect(p0.display_text).toContain("Solved");
    });

    it("should build support welcome buttons with Website cta_url, Live Chat, and Switch Language CTA", () => {
        const payload = buildWelcomeButtons("id");
        const buttons = payload.interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons.length).toBe(3);
        const p0 = JSON.parse(buttons[0].buttonParamsJson);
        const p1 = JSON.parse(buttons[1].buttonParamsJson);
        const p2 = JSON.parse(buttons[2].buttonParamsJson);
        expect(buttons[0].name).toBe("cta_url");
        expect(p0.display_text).toContain("Buka Website");
        expect(p0.url).toBe("https://zwush.store");
        expect(buttons[1].name).toBe("quick_reply");
        expect(p1.id).toBe("btn_start_livechat");
        expect(p1.display_text).toContain("Mulai Live Chat");
        expect(buttons[2].name).toBe("quick_reply");
        expect(p2.id).toBe("act_switch_lang");
        expect(p2.display_text).toContain("English");
        expect(payload.interactiveMessage.body.text).not.toContain("https://zwush.store");
        expect(payload.interactiveMessage.footer.text).toContain("Customer Support");
        expect(Buffer.isBuffer(payload.headerImage)).toBe(true);
        expect((payload.headerImage?.length ?? 0) > 0).toBe(true);
        expect(payload.headerImageMimetype).toBe("image/png");

        const payloadEn = buildWelcomeButtons("en");
        const enButtons = payloadEn.interactiveMessage.nativeFlowMessage.buttons;
        expect(enButtons.length).toBe(3);
        const ep0 = JSON.parse(enButtons[0].buttonParamsJson);
        const ep1 = JSON.parse(enButtons[1].buttonParamsJson);
        const ep2 = JSON.parse(enButtons[2].buttonParamsJson);
        expect(enButtons[0].name).toBe("cta_url");
        expect(ep0.display_text).toContain("Open Website");
        expect(ep0.url).toBe("https://zwush.store");
        expect(enButtons[1].name).toBe("quick_reply");
        expect(ep1.id).toBe("btn_start_livechat");
        expect(ep1.display_text).toContain("Start Live Chat");
        expect(enButtons[2].name).toBe("quick_reply");
        expect(ep2.id).toBe("act_switch_lang");
        expect(ep2.display_text).toContain("Bahasa Indonesia");
        expect(payloadEn.interactiveMessage.body.text).not.toContain("https://zwush.store");
        expect(Buffer.isBuffer(payloadEn.headerImage)).toBe(true);
        expect((payloadEn.headerImage?.length ?? 0) > 0).toBe(true);
        expect(payloadEn.headerImageMimetype).toBe("image/png");
    });
});
