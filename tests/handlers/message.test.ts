import { describe, expect, it, mock, beforeEach } from "bun:test";
import { handleIncomingMessage, type BotContext } from "../../src/handlers/message";
import { AdminGroupLogger } from "../../src/handlers/adminLogger";
import { StateManager } from "../../src/state";

describe("Message Handler (Live Chat Support, ORD-* Lookup, Legacy Admin Fallback)", () => {
    let state: StateManager;
    let sentTexts: Array<{ jid: string; text: string }>;
    let sentButtons: Array<{ jid: string; payload: any }>;
    let sentLists: Array<{ jid: string; payload: any }>;
    let adminLogger: AdminGroupLogger;
    let ctx: BotContext;

    const adminGroupJid = "12036304-admin@g.us";
    const logGroupJid = "12036304-logs@g.us";
    const adminUser = "628999999999@s.whatsapp.net";
    const customerJid = "628111111111@s.whatsapp.net";
    const botJid = "628222222222@s.whatsapp.net";

    beforeEach(() => {
        state = new StateManager();
        state.setMaintenanceMode(false);
        sentTexts = [];
        sentButtons = [];
        sentLists = [];

        adminLogger = new AdminGroupLogger(
            { adminGroupJid, logGroupJid },
            {
                sendMessage: mock(async () => ({ key: { id: "grp-1", remoteJid: adminGroupJid, fromMe: true } })),
                editMessage: mock(async () => {})
            }
        );
        adminLogger.addAdminUser(adminUser);

        ctx = {
            state,
            adminLogger,
            botJid,
            client: {
                getOrderStatus: mock(async (orderId: string) => ({
                    id: orderId,
                    gamertag: "Steve123",
                    itemName: "Hive+ Rank",
                    status: "SUCCESS",
                    totalNominal: 128000
                }))
            } as any,
            sendText: async (jid: string, text: string) => {
                sentTexts.push({ jid, text });
            },
            sendButtons: async (jid: string, payload: any) => {
                sentButtons.push({ jid, payload });
            },
            sendList: async (jid: string, payload: any) => {
                sentLists.push({ jid, payload });
            },
            sendImage: async () => {}
        };
    });

    it("replies with dashboard redirect for legacy btn_admin_* and admin_panel* taps in admin/log groups", async () => {
        const legacyIds = [
            "btn_admin_paid_ORD-101",
            "btn_admin_done_ORD-101",
            "btn_admin_reprocess_ORD-101",
            "btn_admin_cancel_ORD-101",
            "btn_admin_refund_ORD-101",
            "btn_admin_panel",
            "btn_admin_maint_on",
            "admin_panel",
            "admin_panel_balance",
            "admin_panel_vouchers"
        ];

        for (const id of legacyIds) {
            sentTexts = [];
            await handleIncomingMessage(adminGroupJid, false, id, ctx, adminUser);
            expect(sentTexts).toEqual([
                {
                    jid: adminGroupJid,
                    text: "Admin controls moved to https://dash-ihfeuba.zwush.store"
                }
            ]);
            expect(sentButtons.length).toBe(0);
            expect(sentLists.length).toBe(0);
        }

        sentTexts = [];
        await handleIncomingMessage(logGroupJid, false, "btn_admin_paid_ORD-202", ctx, adminUser);
        expect(sentTexts).toEqual([
            {
                jid: logGroupJid,
                text: "Admin controls moved to https://dash-ihfeuba.zwush.store"
            }
        ]);
    });

    it("replies with dashboard redirect for legacy btn_admin_* and admin_panel* taps in private chat", async () => {
        await handleIncomingMessage(adminUser, false, "btn_admin_panel", ctx);
        expect(sentTexts).toEqual([
            {
                jid: adminUser,
                text: "Admin controls moved to https://dash-ihfeuba.zwush.store"
            }
        ]);

        sentTexts = [];
        await handleIncomingMessage(adminUser, false, "admin_panel_orders", ctx);
        expect(sentTexts).toEqual([
            {
                jid: adminUser,
                text: "Admin controls moved to https://dash-ihfeuba.zwush.store"
            }
        ]);
    });

    it("ignores legacy admin actions in unauthorized groups", async () => {
        await handleIncomingMessage("999999999@g.us", false, "btn_admin_paid_ORD-101", ctx, customerJid);
        expect(sentTexts.length).toBe(0);
        expect(sentButtons.length).toBe(0);
        expect(sentLists.length).toBe(0);
    });

    it("does not open admin panel menu on bot mention in admin group", async () => {
        await handleIncomingMessage(adminGroupJid, false, "@628222222222", ctx, adminUser);
        await handleIncomingMessage(adminGroupJid, false, "@", ctx, adminUser);
        expect(sentLists.length).toBe(0);
        expect(sentButtons.length).toBe(0);
        expect(sentTexts.length).toBe(0);
    });

    it("keeps ORD-* order status lookup working normally in private chat", async () => {
        await handleIncomingMessage(customerJid, false, "#ORD-XYZ789", ctx);
        expect(ctx.client.getOrderStatus).toHaveBeenCalledWith("ORD-XYZ789");
        expect(sentTexts.length).toBe(1);
        expect(sentTexts[0]?.jid).toBe(customerJid);
        expect(sentTexts[0]?.text).toContain("ORD-XYZ789");
        expect(sentTexts[0]?.text).toContain("Hive+ Rank");
    });

    it("keeps supportFlow live chat start and admin btn_admin_solved_* resolution working", async () => {
        await handleIncomingMessage(customerJid, false, "btn_start_livechat_ORD-LIVE5", ctx);
        expect(state.getSession(customerJid).step).toBe("LIVE_CHAT");
        expect(state.getSession(customerJid).liveChatOrderId).toBe("ORD-LIVE5");

        sentTexts = [];
        await handleIncomingMessage(adminGroupJid, false, `btn_admin_solved_${customerJid}`, ctx, adminUser);
        expect(state.getSession(customerJid).step).toBe("IDLE");
        expect(sentTexts.some((m) => m.jid === customerJid && m.text.includes("SELESAI"))).toBe(true);
        expect(sentTexts.some((m) => m.jid === adminGroupJid && m.text.includes("LIVE CHAT DISELESAIKAN"))).toBe(true);
    });

    it("ignores empty and whitespace-only messages safely without throwing", async () => {
        await handleIncomingMessage(customerJid, false, "", ctx);
        await handleIncomingMessage(customerJid, false, "   \n\t  ", ctx);
        await handleIncomingMessage(
            {
                key: { remoteJid: customerJid, fromMe: false },
                message: { conversation: "   " }
            },
            ctx
        );
        expect(sentTexts.length).toBe(0);
        expect(sentButtons.length).toBe(0);
        expect(sentLists.length).toBe(0);
    });

    it("does not auto-reply with welcome template for web-generated support, refund, kendala, FAILED, or Minecoins messages", async () => {
        const webTemplates = [
            "Halo Admin Zwush Store, saya butuh bantuan / refund untuk pesanan yang sudah dibayar:\nOrder ID: ORD-ABC123\nGamertag: Steve123\nItem: Hive+ Rank",
            "Hello Zwush Store Admin, I need help / refund for my paid order:\nOrder ID: ORD-ABC123\nGamertag: Steve123\nItem: Hive+ Rank",
            "Halo Admin Zwush Store, saya ingin mengajukan *REFUND* untuk pesanan yang dibatalkan:\nOrder ID: ORD-REF01\nAlasan: Salah pilih item",
            "Hello Zwush Store Admin, I want to request a *REFUND* for my cancelled order:\nOrder ID: ORD-REF02\nReason: Wrong item",
            "Halo Admin Zwush Store, saya mengalami kendala pembayaran untuk pesanan:\nOrder ID: ORD-PAY99\nNominal: Rp 128.000",
            "Hello Zwush Store Admin, I need help with payment for my order:\nOrder ID: ORD-PAY88",
            "Halo Admin Zwush Store, pesanan saya berstatus FAILED:\nOrder ID: ORD-FAIL1\nGamertag: Steve123",
            "Halo Admin Zwush Store, saya ingin pesan Top Up Minecoins:\nPaket: 1720 Minecoins\nHarga: Rp 125.000",
            "Min mau refund dong\nOrder ID: ORD-EDIT1\nGamertag: Steve123",
        ];

        for (const msg of webTemplates) {
            sentTexts = [];
            sentButtons = [];
            sentLists = [];
            await handleIncomingMessage(customerJid, false, msg, ctx);
            expect(sentTexts.length).toBe(0);
            expect(sentButtons.length).toBe(0);
            expect(sentLists.length).toBe(0);
        }

        // Normal casual greeting still triggers the welcome template
        await handleIncomingMessage(customerJid, false, "Halo min, mau tanya dong", ctx);
        expect(sentTexts.length + sentButtons.length).toBeGreaterThan(0);
    });
});
