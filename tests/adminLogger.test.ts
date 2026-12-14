import { describe, expect, it, mock } from "bun:test";
import { AdminGroupLogger, type GroupMessageSender } from "../src/handlers/adminLogger";

describe("AdminGroupLogger", () => {
    it("should send log message on new order and store message key", async () => {
        const sentCalls: Array<{ jid: string; content: any; options?: any }> = [];
        const mockKey = { id: "msg_123", remoteJid: "group@g.us", fromMe: true };

        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (jid: string, content: any, options?: any) => {
                sentCalls.push({ jid, content, options });
                return { key: mockKey };
            }),
            editMessage: mock(async () => {})
        };

        const logger = new AdminGroupLogger("group@g.us", mockSender);

        await logger.logNewOrder({
            orderId: "ORD-123",
            itemName: "Dragon Pet",
            gamertag: "Steve123",
            totalNominal: 25012,
            platformUserId: "628999@s.whatsapp.net"
        });

        expect(sentCalls.length).toBe(1);
        // 1. Read-only Order Log Message (no follow-up admin action buttons)
        expect(sentCalls[0]?.jid).toBe("group@g.us");
        expect(typeof sentCalls[0]?.content).toBe("string");
        expect(sentCalls[0]?.content).toContain("ORDER BARU");
        expect(sentCalls[0]?.content).toContain("#ORD-123");
        expect(sentCalls[0]?.content).toContain("Dragon Pet");
        expect(sentCalls[0]?.content).toContain("Steve123");
        expect(sentCalls[0]?.content).toContain("25.012");
        expect(sentCalls[0]?.content).toContain("Menunggu Pembayaran");
    });

    it("should edit group message when order status changes", async () => {
        let editedJid = "";
        let editedKey: any = null;
        let editedText = "";
        const mockKey = { id: "msg_123", remoteJid: "group@g.us", fromMe: true };

        const mockSender: GroupMessageSender = {
            sendMessage: mock(async () => ({ key: mockKey })),
            editMessage: mock(async (jid: string, key: any, newText: string) => {
                editedJid = jid;
                editedKey = key;
                editedText = newText;
            })
        };

        const logger = new AdminGroupLogger("group@g.us", mockSender);

        await logger.logNewOrder({
            orderId: "ORD-123",
            itemName: "Dragon Pet",
            gamertag: "Steve123",
            totalNominal: 25012,
            platformUserId: "628999@s.whatsapp.net"
        });

        await logger.updateOrderStatus("ORD-123", "QUEUED");

        expect(editedJid).toBe("group@g.us");
        expect(editedKey).toEqual(mockKey);
        expect(editedText).toContain("Pembayaran Diterima / Dalam Antrean");

        await logger.updateOrderStatus("ORD-123", "INSUFFICIENT_TOKENS");
        expect(editedText).toContain("Token Kurang / Menunggu Restock");

        await logger.updateOrderStatus("ORD-123", "SUCCESS");
        expect(editedText).toContain("Selesai Dikirim (COMPLETED)");
    });

    it("should gracefully do nothing if no admin group configured or order not tracked", async () => {
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async () => ({})),
            editMessage: mock(async () => {})
        };

        const logger = new AdminGroupLogger("", mockSender);
        await logger.logNewOrder({
            orderId: "ORD-999",
            itemName: "Hat",
            gamertag: "Gamer",
            totalNominal: 15000,
            platformUserId: "user"
        });
        expect(mockSender.sendMessage).not.toHaveBeenCalled();

        await logger.updateOrderStatus("ORD-UNKNOWN", "SUCCESS");
        expect(mockSender.editMessage).not.toHaveBeenCalled();
    });

    it("should send admin mention alert to group when notifyInsufficientTokens is called", async () => {
        let sentContent: any = null;
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (_jid: string, content: any) => {
                sentContent = content;
                return {};
            }),
            editMessage: mock(async () => {})
        };

        const logger = new AdminGroupLogger("120363@g.us", mockSender);
        await logger.notifyInsufficientTokens({
            orderId: "ORD-INSUFF-99",
            itemName: "Dragon Pet",
            gamertag: "Steve123"
        });

        expect(mockSender.sendMessage).toHaveBeenCalled();
        expect(sentContent).toBeDefined();
        expect(sentContent.text).toContain("RESTOCK TOKEN DIBUTUHKAN");
    });

    it("should handle zapo-js publish result with id instead of key and edit message on status update", async () => {
        let editedKey: any = null;
        let editedText = "";
        const mockSender: GroupMessageSender = {
            // zapo-js returns { id: "3EB0..." }
            sendMessage: mock(async () => ({ id: "zapo_msg_999", attempts: 1 })),
            editMessage: mock(async (_jid: string, key: any, newText: string) => {
                editedKey = key;
                editedText = newText;
            })
        };

        const logger = new AdminGroupLogger("group@g.us", mockSender);
        await logger.logNewOrder({
            orderId: "ORD-ZAPO-1",
            itemName: "Dragon Pet",
            gamertag: "Steve123",
            totalNominal: 25012,
            platformUserId: "628999@s.whatsapp.net"
        });

        await logger.updateOrderStatus("ORD-ZAPO-1", "QUEUED");
        expect(editedKey).toEqual({ id: "zapo_msg_999", remoteJid: "group@g.us", fromMe: true });
        expect(editedText).toContain("Pembayaran Diterima / Dalam Antrean");
    });

    it("should fallback to sending new message if editMessage throws", async () => {
        const fallbackSentMessages: string[] = [];
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (_jid: string, content: any) => {
                const text = typeof content === "string" ? content : (content?.text || "");
                fallbackSentMessages.push(text);
                return { id: "msg_init" };
            }),
            editMessage: mock(async () => {
                throw new Error("WhatsApp edit window expired");
            })
        };

        const logger = new AdminGroupLogger("group@g.us", mockSender);
        await logger.logNewOrder({
            orderId: "ORD-FALLBACK-1",
            itemName: "Dragon Pet",
            gamertag: "Steve123",
            totalNominal: 25012,
            platformUserId: "628999@s.whatsapp.net"
        });

        await logger.updateOrderStatus("ORD-FALLBACK-1", "SUCCESS");
        expect(fallbackSentMessages.some(m => typeof m === "string" && m.includes("Selesai Dikirim (COMPLETED)"))).toBe(true);
        expect(fallbackSentMessages.some(m => typeof m === "string" && m.includes("#ORD-FALLBACK-1"))).toBe(true);
    });

    it("should send status update to group if order was not in memory (e.g. after bot restart)", async () => {
        let sentMessage = "";
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (_jid: string, content: any) => {
                sentMessage = typeof content === "string" ? content : content.text;
                return { id: "msg_restarted" };
            }),
            editMessage: mock(async () => {})
        };

        const logger = new AdminGroupLogger("group@g.us", mockSender);
        // Order was never logged in this session
        await logger.updateOrderStatus("ORD-RESTARTED-1", "SUCCESS", {
            itemName: "Dragon Pet",
            gamertag: "Steve123",
            platformUserId: "628999@s.whatsapp.net"
        });

        expect(mockSender.sendMessage).toHaveBeenCalled();
        expect(sentMessage).toContain("#ORD-RESTARTED-1");
        expect(sentMessage).toContain("Dragon Pet");
        expect(sentMessage).toContain("Steve123");
        expect(sentMessage).toContain("Selesai Dikirim (COMPLETED)");
    });

    it("should manage separate logGroupJid and adminGroupJid correctly", async () => {
        const sentJids: string[] = [];
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (jid: string) => {
                sentJids.push(jid);
                return { id: "msg_test" };
            }),
            editMessage: mock(async () => {})
        };

        const logger = new AdminGroupLogger(
            { logGroupJid: "logs@g.us", adminGroupJid: "admins@g.us" },
            mockSender
        );

        expect(logger.getLogGroupJid()).toBe("logs@g.us");
        expect(logger.getAdminGroupJid()).toBe("admins@g.us");

        // Order logs go to log group only (read-only log card, no buttons)
        await logger.logNewOrder({
            orderId: "ORD-SPLIT-1",
            itemName: "Dragon Pet",
            gamertag: "Steve123",
            totalNominal: 25012,
            platformUserId: "628999@s.whatsapp.net"
        });
        expect(sentJids).toEqual(["logs@g.us"]);

        // Insufficient tokens alert broadcasts to both admin and log groups
        sentJids.length = 0;
        await logger.notifyInsufficientTokens({
            orderId: "ORD-SPLIT-1",
            itemName: "Dragon Pet",
            gamertag: "Steve123"
        });
        expect(sentJids).toContain("admins@g.us");
        expect(sentJids).toContain("logs@g.us");
    });

    it("should update log card in-place without sending retry buttons when order fails or is held", async () => {
        const sentCalls: Array<{ jid: string; content: any; options?: any }> = [];
        const editedTexts: string[] = [];
        const mockKey = { id: "msg_log_fail", remoteJid: "log@g.us", fromMe: true };
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (jid: string, content: any, options?: any) => {
                sentCalls.push({ jid, content, options });
                return { key: mockKey };
            }),
            editMessage: mock(async (_jid: string, _key: any, newText: string) => {
                editedTexts.push(newText);
            })
        };

        const logger = new AdminGroupLogger("log@g.us", mockSender);
        await logger.logNewOrder({
            orderId: "ORD-FAIL-1",
            itemName: "XP Boost",
            gamertag: "Steve",
            totalNominal: 8000,
            platformUserId: "628111@s.whatsapp.net"
        });

        sentCalls.length = 0;
        await logger.updateOrderStatus("ORD-FAIL-1", "FAILED", { failureReason: "Gagal menghubungkan ke Hive" });

        expect(sentCalls.length).toBe(0);
        expect(editedTexts.length).toBe(1);
        expect(editedTexts[0]).toContain("Gagal: Gagal menghubungkan ke Hive");
    });

    it("should send support request with solved button", async () => {
        const sentCalls: Array<{ jid: string; content: any; options?: any }> = [];
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (jid: string, content: any, options?: any) => {
                sentCalls.push({ jid, content, options });
                return { id: "msg_support" };
            }),
            editMessage: mock(async () => {})
        };

        const logger = new AdminGroupLogger({ logGroupJid: "logs@g.us", adminGroupJid: "admins@g.us" }, mockSender);
        await logger.notifySupportRequest({
            orderId: "ORD-TICKET-1",
            platformUserId: "628999888777@s.whatsapp.net",
            reason: "User minta bantuan admin"
        });

        expect(sentCalls.length).toBe(2);
        // Call 1: Alert text with @everyone
        expect(sentCalls[0]?.content?.text || sentCalls[0]?.content).toContain("SUPPORT TICKET");
        // Call 2: Solved interactive button
        const btn = sentCalls[1]?.content?.interactiveMessage?.nativeFlowMessage?.buttons[0];
        expect(btn?.buttonParamsJson).toContain("btn_admin_solved_628999888777@s.whatsapp.net");
    });

    it("should format web:guest and web:phone buyer contacts and reconstruct missing entry when totalNominal is provided", async () => {
        const sentCalls: Array<{ jid: string; content: any }> = [];
        const editedTexts: string[] = [];
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (jid: string, content: any) => {
                sentCalls.push({ jid, content });
                return { key: { id: "msg_web_1", remoteJid: jid, fromMe: true } };
            }),
            editMessage: mock(async (_jid: string, _key: any, newText: string) => {
                editedTexts.push(newText);
            }),
        };

        const logger = new AdminGroupLogger("logs@g.us", mockSender);

        await logger.logNewOrder({
            orderId: "ORD-WEB1",
            itemName: "Hive+ Rank",
            gamertag: "WebGuest",
            totalNominal: 128321,
            platformUserId: "web:guest",
        });

        expect(sentCalls[0]?.content).toContain("ORDER BARU");
        expect(sentCalls[0]?.content).toContain("Web (Tanpa No. WA)");
        expect(sentCalls[0]?.content).toContain("128.321");

        // Reconstruct untracked order after restart if totalNominal is present
        await logger.updateOrderStatus("ORD-WEB2", "QUEUED", {
            itemName: "Baby Dragon",
            gamertag: "WebWaUser",
            platformUserId: "web:6281234567890",
            totalNominal: 64111,
        });
        expect(sentCalls.length).toBe(2);
        expect(sentCalls[1]?.content).toContain("ORDER BARU");
        expect(sentCalls[1]?.content).toContain("wa.me/6281234567890 (+6281234567890)");
        expect(sentCalls[1]?.content).toContain("64.111");

        // Subsequent update edits ORD-WEB2 in-place
        await logger.updateOrderStatus("ORD-WEB2", "SUCCESS", {
            itemName: "Baby Dragon",
            gamertag: "WebWaUser",
            platformUserId: "web:6281234567890",
            totalNominal: 64111,
        });
        expect(editedTexts.length).toBe(1);
        expect(editedTexts[0]).toContain("ORDER BARU");
        expect(editedTexts[0]).toContain("Selesai Dikirim (COMPLETED)");
    });

    it("should send read-only text on notifyRefundRequest, paid CANCELLED updates without buttons, and update card on REFUNDED", async () => {
        const sentCalls: Array<{ jid: string; content: any; options?: any }> = [];
        const editedTexts: string[] = [];
        const mockSender: GroupMessageSender = {
            sendMessage: mock(async (jid: string, content: any, options?: any) => {
                sentCalls.push({ jid, content, options });
                return { key: { id: `msg_${sentCalls.length}`, remoteJid: jid, fromMe: true } };
            }),
            editMessage: mock(async (_jid: string, _key: any, newText: string) => {
                editedTexts.push(newText);
            }),
        };

        const logger = new AdminGroupLogger({ logGroupJid: "logs@g.us", adminGroupJid: "admins@g.us" }, mockSender);

        await logger.logNewOrder({
            orderId: "ORD-RF1",
            itemName: "Void Bundle",
            gamertag: "zwush",
            totalNominal: 77723,
            platformUserId: "web:guest",
        });

        await logger.notifyRefundRequest({
            orderId: "ORD-RF1",
            itemName: "Void Bundle",
            gamertag: "zwush",
            totalNominal: 77723,
            reason: "Item sudah dimiliki",
            source: "Web (Ajukan Refund WA)",
        });

        const refundReqCall = sentCalls[sentCalls.length - 1];
        expect(refundReqCall?.jid).toBe("logs@g.us");
        expect(typeof refundReqCall?.content).toBe("string");
        expect(refundReqCall?.content).toContain("PERMINTAAN REFUND");
        expect(refundReqCall?.content).toContain("#ORD-RF1");
        expect(refundReqCall?.content).toContain("Void Bundle");
        expect(refundReqCall?.content).toContain("zwush");
        expect(refundReqCall?.content).toContain("77.723");
        expect(refundReqCall?.content).toContain("Item sudah dimiliki");
        expect(refundReqCall?.options?.quote?.id).toBe("msg_1");

        const callsBeforeCancel = sentCalls.length;
        // Paid admin cancel updates card in-place without sending follow-up refund button
        await logger.updateOrderStatus("ORD-RF1", "CANCELLED", {
            paid: true,
            skipRefundButton: false,
            failureReason: "[Dibatalkan oleh Admin] Manual refund",
        });
        expect(sentCalls.length).toBe(callsBeforeCancel);
        expect(editedTexts[editedTexts.length - 1]).toContain("Dibatalkan");

        // REFUNDED status updates the main card in-place
        await logger.updateOrderStatus("ORD-RF1", "REFUNDED");
        expect(editedTexts[editedTexts.length - 1]).toContain("Sudah Di-refund");
    });
});

