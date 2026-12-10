import { describe, expect, it } from "bun:test";
import {
    buildAdminOrderActionButtons,
    buildAdminOrderFailureButtons,
    buildUserOrderFailureButtons,
    buildAdminSupportSolvedButtons,
    buildWelcomeButtons,
    buildAdminAccountsButtons,
    buildAdminAccountsListMenu,
    buildAdminAccountPickerButtons,
    buildAdminAccountDetailButtons,
    buildAdminAccountDeleteConfirmButtons
} from "../src/utils/interactiveBuilders";

describe("interactiveBuilders", () => {
    it("should build admin order action buttons for new orders (paid, done, and cancel)", () => {
        const payload = buildAdminOrderActionButtons("ORD-12345", "id");
        const buttons = payload.interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons.length).toBe(3);
        const p0 = JSON.parse(buttons[0].buttonParamsJson);
        const p1 = JSON.parse(buttons[1].buttonParamsJson);
        const p2 = JSON.parse(buttons[2].buttonParamsJson);
        expect(p0.id).toBe("btn_admin_paid_ORD-12345");
        expect(p0.display_text).toBe("Mark as paid");
        expect(p1.id).toBe("btn_admin_done_ORD-12345");
        expect(p1.display_text).toBe("Mark as completed");
        expect(p2.id).toBe("btn_admin_cancel_ORD-12345");
        expect(p2.display_text).toBe("Batal");
    });

    it("should build admin order failure retry and cancel buttons", () => {
        const payload = buildAdminOrderFailureButtons("ORD-12345", "Token Gibot habis", "id");
        const buttons = payload.interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons.length).toBe(2);
        const p0 = JSON.parse(buttons[0].buttonParamsJson);
        const p1 = JSON.parse(buttons[1].buttonParamsJson);
        expect(p0.id).toBe("btn_admin_reprocess_ORD-12345");
        expect(p0.display_text).toBe("Retry");
        expect(p1.id).toBe("btn_admin_cancel_ORD-12345");
        expect(p1.display_text).toBe("Batal");
        expect(payload.text).toContain("Token Gibot habis");
    });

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

    it("should build admin accounts list menu, per-account detail buttons, and delete confirm buttons", () => {
        const acc = {
            id: "acc-1",
            gamertag: "wushwushz",
            tokenBalance: 10,
            costumeTokens: 2,
            status: "DRAINED" as const,
            lastUsedAt: null,
            lastSyncedAt: null
        };
        const menu = buildAdminAccountsListMenu("Summary", [acc], "en");
        expect(menu.listMessage.sections.length).toBe(2);
        expect(menu.listMessage.sections[0]!.rows.map((r: any) => r.rowId)).toEqual([
            "admin_account_add",
            "admin_account_refresh_all",
            "btn_admin_panel"
        ]);
        expect(menu.listMessage.sections[1]!.rows[0]!.rowId).toBe("admin_account_select_acc-1");
        expect(menu.listMessage.sections[1]!.rows[0]!.title).toBe("wushwushz");

        const detail = buildAdminAccountDetailButtons(acc, "en");
        expect(detail.buttons.map((b) => b.id)).toEqual([
            "admin_account_refresh_acc-1",
            "admin_account_delete_confirm_acc-1",
            "admin_panel_accounts"
        ]);

        const confirm = buildAdminAccountDeleteConfirmButtons(acc, "en");
        expect(confirm.buttons.map((b) => b.id)).toEqual([
            "admin_account_delete_acc-1",
            "admin_account_select_acc-1"
        ]);
    });

    it("should build group accounts buttons and paginated account picker buttons", () => {
        const makeAcc = (idx: number) => ({
            id: `acc-${idx}`,
            gamertag: `tag${idx}`,
            tokenBalance: idx * 5,
            costumeTokens: 0,
            status: "ACTIVE" as const,
            lastUsedAt: null,
            lastSyncedAt: null
        });

        const withAccounts = buildAdminAccountsButtons("Summary", "id", true);
        expect(withAccounts.buttons.map((b) => b.id)).toEqual([
            "admin_account_pick_page_1",
            "admin_account_refresh_all",
            "admin_account_add"
        ]);

        const withoutAccounts = buildAdminAccountsButtons("Empty", "id", false);
        expect(withoutAccounts.buttons.map((b) => b.id)).toEqual([
            "admin_account_add",
            "admin_account_refresh_all",
            "btn_admin_panel"
        ]);

        const accounts = [makeAcc(1), makeAcc(2), makeAcc(3)];
        const page1 = buildAdminAccountPickerButtons(accounts, 1, "en");
        expect(page1.buttons.map((b) => b.id)).toEqual([
            "admin_account_select_acc-1",
            "admin_account_select_acc-2",
            "admin_account_pick_page_2"
        ]);

        const page2 = buildAdminAccountPickerButtons(accounts, 2, "en");
        expect(page2.buttons.map((b) => b.id)).toEqual([
            "admin_account_select_acc-3",
            "admin_panel_accounts"
        ]);
    });
});
