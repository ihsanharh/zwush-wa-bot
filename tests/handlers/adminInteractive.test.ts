import { describe, it, expect, beforeEach, mock } from "bun:test";
import { handleIncomingMessage } from "../../src/handlers/message";
import { AdminGroupLogger } from "../../src/handlers/adminLogger";
import { StateManager } from "../../src/state";
import type { BotContext } from "../../src/handlers/message";

describe("Admin Interactive Legacy Redirect & Support Solved", () => {
    let state: StateManager;
    let sentTexts: { jid: string; text: string }[];
    let mockContext: BotContext;
    const adminGroupJid = "12036304@g.us";
    const adminUser = "628999999999@s.whatsapp.net";
    const nonAdminUser = "628111111111@s.whatsapp.net";

    beforeEach(() => {
        state = new StateManager();
        sentTexts = [];

        const adminLogger = new AdminGroupLogger(
            { adminGroupJid, logGroupJid: adminGroupJid },
            {
                sendMessage: async () => ({ id: "msg-1" }),
                editMessage: async () => ({})
            }
        );

        mockContext = {
            state,
            adminLogger,
            client: {
                reprocessOrder: mock(async (id: string) => ({ success: true, orderId: id })),
                updateOrderStatus: mock(async (id: string, status: string) => ({ success: true, orderId: id, status })),
                cancelOrder: mock(async (id: string) => ({ orderId: id, status: "CANCELLED" }))
            } as any,
            sendText: async (jid: string, text: string) => {
                sentTexts.push({ jid, text });
            },
            sendImage: async () => ({})
        };
    });

    it("should redirect legacy order action button clicks without mutating orders", async () => {
        for (const actionId of [
            "btn_admin_reprocess_ORD-12345",
            "btn_admin_done_ORD-999",
            "btn_admin_cancel_ORD-777"
        ]) {
            sentTexts = [];
            await handleIncomingMessage(adminGroupJid, false, actionId, mockContext, adminUser);
            expect(sentTexts).toEqual([
                {
                    jid: adminGroupJid,
                    text: "Admin controls moved to https://dash-ihfeuba.zwush.store"
                }
            ]);
        }

        expect(mockContext.client.reprocessOrder).not.toHaveBeenCalled();
        expect(mockContext.client.updateOrderStatus).not.toHaveBeenCalled();
        expect(mockContext.client.cancelOrder).not.toHaveBeenCalled();
    });

    it("should ignore legacy admin action clicks from non-authorized groups", async () => {
        await handleIncomingMessage(
            "1203999999@g.us",
            false,
            "btn_admin_reprocess_ORD-12345",
            mockContext,
            nonAdminUser
        );
        expect(sentTexts.length).toBe(0);
        expect(mockContext.client.reprocessOrder).not.toHaveBeenCalled();
    });

    it("notifySupportRequest should send interactive solved button", async () => {
        let sentMessagePayload: any = null;
        const logger = new AdminGroupLogger(
            { adminGroupJid: "12036304@g.us" },
            {
                sendMessage: async (_jid, content) => {
                    sentMessagePayload = content;
                    return { id: "msg-btn" };
                },
                editMessage: async () => ({})
            }
        );

        await logger.notifySupportRequest({
            orderId: "ORD-FAIL1",
            platformUserId: "628123456@s.whatsapp.net",
            reason: "Gamertag failed"
        });

        expect(sentMessagePayload).toBeDefined();
        expect(sentMessagePayload.interactiveMessage).toBeDefined();
        const buttons = sentMessagePayload.interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons.length).toBe(1);
        const b0 = JSON.parse(buttons[0].buttonParamsJson);
        expect(b0.id).toBe("btn_admin_solved_628123456@s.whatsapp.net");
    });
});
