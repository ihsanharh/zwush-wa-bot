import { describe, expect, it, mock, beforeEach } from "bun:test";
import { handleIncomingMessage, type BotContext } from "../../src/handlers/message";
import { StateManager } from "../../src/state";
import { AdminGroupLogger, type GroupMessageSender } from "../../src/handlers/adminLogger";

describe("Customer Support & Live Chat Flow", () => {
    let sentTexts: Array<{ jid: string; text: string }>;
    let sentButtons: Array<{ jid: string; payload: any }>;
    let adminGroupMessages: Array<{ jid: string; content: any }>;
    let state: StateManager;
    let adminLogger: AdminGroupLogger;
    let ctx: BotContext;

    const adminGroupJid = "12036304-admin@g.us";
    const adminUser = "628111000111@s.whatsapp.net";
    const customerJid = "628999888777@s.whatsapp.net";

    beforeEach(() => {
        sentTexts = [];
        sentButtons = [];
        adminGroupMessages = [];
        state = new StateManager();
        state.setMaintenanceMode(false);

        const groupSender: GroupMessageSender = {
            sendMessage: mock(async (jid: string, content: any) => {
                adminGroupMessages.push({ jid, content });
                return { key: { id: "grp-msg-1", remoteJid: jid, fromMe: true } };
            }),
            editMessage: mock(async () => {})
        };

        adminLogger = new AdminGroupLogger(
            {
                logGroupJid: "12036304-logs@g.us",
                adminGroupJid
            },
            groupSender
        );
        adminLogger.addAdminParticipants([adminUser]);

        ctx = {
            client: {
                getOrderStatus: mock(async (orderId: string) => ({
                    id: orderId,
                    gamertag: "Steve123",
                    itemName: "Hive+ Rank",
                    status: "SUCCESS",
                    totalNominal: 128000
                }))
            } as any,
            state,
            adminLogger,
            botJid: "628222222222@s.whatsapp.net",
            sendText: async (jid: string, text: string) => {
                sentTexts.push({ jid, text });
            },
            sendButtons: async (jid: string, payload: any) => {
                sentButtons.push({ jid, payload });
            },
            sendImage: async () => {},
            sendList: async () => {}
        };
    });

    it("should send Support Welcome card with cta_url pointing to zwush.store and 10s cooldown", async () => {
        await handleIncomingMessage(customerJid, false, "Halo admin", ctx);

        expect(sentButtons.length).toBe(1);
        expect(sentButtons[0]?.jid).toBe(customerJid);
        const flowBtns = sentButtons[0]?.payload.interactiveMessage?.nativeFlowMessage?.buttons || [];
        expect(flowBtns[0]?.name).toBe("cta_url");
        expect(JSON.parse(flowBtns[0]?.buttonParamsJson || "{}").url).toBe("https://zwush.store");
        expect(sentButtons[0]?.payload.buttons.map((b: any) => b.id)).toEqual([
            "btn_start_livechat",
            "act_switch_lang"
        ]);

        // Second greeting within cooldown is silently dropped
        await handleIncomingMessage(customerJid, false, "P", ctx);
        expect(sentButtons.length).toBe(1);
    });

    it("should switch language between id and en via act_switch_lang", async () => {
        await handleIncomingMessage(customerJid, false, "act_switch_lang", ctx);
        expect(state.getLanguage(customerJid)).toBe("en");
        expect(sentButtons.length).toBe(1);
        expect(sentButtons[0]?.payload.text).toContain("Welcome to");
        expect(sentButtons[0]?.payload.buttons[0].id).toBe("btn_start_livechat");

        await handleIncomingMessage(customerJid, false, "act_switch_lang", ctx);
        expect(state.getLanguage(customerJid)).toBe("id");
        expect(sentButtons.length).toBe(2);
        expect(sentButtons[1]?.payload.text).toContain("Selamat datang");
    });

    it("should look up order status on bare ORD-XXXXXX inquiry", async () => {
        await handleIncomingMessage(customerJid, false, "#ORD-ABC123", ctx);
        expect(ctx.client.getOrderStatus).toHaveBeenCalledWith("ORD-ABC123");
        expect(sentTexts.length).toBe(1);
        expect(sentTexts[0]?.text).toContain("ORD-ABC123");
        expect(sentTexts[0]?.text).toContain("Hive+ Rank");
    });

    it("should start Live Chat, notify admin group with Solved button, pause bot replies, and resume when admin marks Solved", async () => {
        await handleIncomingMessage(customerJid, false, "btn_start_livechat_ORD-FAIL9", ctx);

        expect(state.getSession(customerJid).step).toBe("LIVE_CHAT");
        expect(state.getSession(customerJid).liveChatOrderId).toBe("ORD-FAIL9");
        expect(sentTexts.length).toBe(1);
        expect(sentTexts[0]?.text).toContain("LIVE CHAT");
        expect(adminGroupMessages.length).toBe(2);
        expect(adminGroupMessages[0]?.jid).toBe(adminGroupJid);
        expect(adminGroupMessages[1]?.jid).toBe(adminGroupJid);

        // Customer follow-up while LIVE_CHAT is active must NOT trigger auto-reply
        sentTexts = [];
        sentButtons = [];
        await handleIncomingMessage(customerJid, false, "Halo min tolong cek", ctx);
        expect(sentTexts.length).toBe(0);
        expect(sentButtons.length).toBe(0);

        // Admin marks ticket Solved in admin group
        await handleIncomingMessage(
            adminGroupJid,
            false,
            `btn_admin_solved_${customerJid}`,
            ctx,
            adminUser
        );
        expect(state.getSession(customerJid).step).toBe("IDLE");
        expect(sentTexts.some((m) => m.jid === customerJid && m.text.includes("SELESAI"))).toBe(true);

        // Customer messages again after ticket solved -> receives normal Support Welcome card
        sentButtons = [];
        state.setLastGreetingAt(customerJid, 0);
        await handleIncomingMessage(customerJid, false, "Makasih min", ctx);
        expect(sentButtons.length).toBe(1);
    });

    it("should block btn_start_livechat for regular users when maintenance mode is ON", async () => {
        state.setMaintenanceMode(true);

        await handleIncomingMessage(customerJid, false, "btn_start_livechat", ctx);

        expect(state.getSession(customerJid).step).toBe("IDLE");
        expect(sentTexts.length).toBe(1);
        expect(sentTexts[0]?.text).toContain("PEMELIHARAAN");
        expect(adminGroupMessages.length).toBe(0);
    });
});
