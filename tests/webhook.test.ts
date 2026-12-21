import { describe, expect, it, mock } from "bun:test";
import { createWebhookApp } from "../src/handlers/webhook";
import { AdminGroupLogger } from "../src/handlers/adminLogger";
import { StateManager } from "../src/state";

describe("Webhook Server", () => {
    it("should accept valid payload and dispatch WhatsApp notification", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const app = createWebhookApp(mockSender, "628123456789");

        const payload = {
            orderId: "ord_abc",
            platform: "whatsapp",
            platformUserId: "628999999999@s.whatsapp.net",
            gamertag: "Viosca",
            itemName: "Dragon Pet",
            status: "SUCCESS" as const,
            message: "Gift delivered successfully"
        };

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        expect(res.status).toBe(200);
        const json = (await res.json()) as { success: boolean };
        expect(json.success).toBe(true);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.jid).toBe("628999999999@s.whatsapp.net");
        expect(sentMessages[0]?.text).toContain("BUKTI TRANSAKSI");
        expect(sentMessages[0]?.text).toContain("BERHASIL (GIFT TERKIRIM)");
        expect(sentMessages[0]?.text).toContain("ord_abc");
        expect(sentMessages[0]?.text).toContain("628999999999");
    });

    it("should send plain text final receipt on SUCCESS even when sender.sendButtons is provided", async () => {
        const sentButtons: Array<{ jid: string; payload: any }> = [];
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            }),
            sendButtons: mock(async (jid: string, payload: any) => {
                sentButtons.push({ jid, payload });
            })
        };

        const app = createWebhookApp({
            sender: mockSender
        });

        const payload = {
            orderId: "ord_success_plain",
            platform: "whatsapp",
            platformUserId: "628999999999@s.whatsapp.net",
            gamertag: "Viosca",
            itemName: "Dragon Pet",
            totalNominal: 35123,
            status: "SUCCESS" as const,
            message: "Gift delivered successfully"
        };

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        expect(res.status).toBe(200);
        expect(sentMessages.length).toBe(1);
        expect(sentButtons.length).toBe(0);
        expect(sentMessages[0]?.jid).toBe("628999999999@s.whatsapp.net");
        expect(sentMessages[0]?.text.startsWith("```\n")).toBe(true);
        expect(sentMessages[0]?.text).toContain("BUKTI TRANSAKSI");
        expect(sentMessages[0]?.text).toContain("BERHASIL (GIFT TERKIRIM)");
        expect(sentMessages[0]?.text).toContain("Total Bayar  : Rp 35.123 (QRIS)");
    });

    it("should notify customer when order has expired", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const app = createWebhookApp(mockSender, "628123456789");

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_exp",
                platform: "whatsapp",
                platformUserId: "628111111111@s.whatsapp.net",
                gamertag: "Notch",
                itemName: "Ultimate Rank",
                status: "EXPIRED",
                message: "Payment window expired"
            })
        });

        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.text).toContain("KEDALUWARSA");
        expect(sentMessages[0]?.text).toContain("zwush.store");
    });

    it("should NOT notify buyer when status is QUEUED or GIFTING while still updating adminLogger", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const updateOrderStatusMock = mock(async () => {});

        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const app = createWebhookApp({
            sender: mockSender,
            adminLogger: { updateOrderStatus: updateOrderStatusMock } as any,
        });

        const resQueued = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_paid",
                platform: "web",
                platformUserId: "web:628999999999",
                gamertag: "Steve",
                itemName: "Dragon Pet",
                status: "QUEUED",
                message: "Payment verified"
            })
        });

        const resGifting = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_paid",
                platform: "web",
                platformUserId: "web:628999999999",
                gamertag: "Steve",
                itemName: "Dragon Pet",
                status: "GIFTING",
                message: "Gifting in progress"
            })
        });

        expect(resQueued.status).toBe(200);
        expect(((await resQueued.json()) as any).silent).toBe(true);
        expect(resGifting.status).toBe(200);
        expect(((await resGifting.json()) as any).silent).toBe(true);
        expect(updateOrderStatusMock).toHaveBeenCalledTimes(2);
        expect(sentMessages.length).toBe(0);
    });

    it("should notify admin group and send delay reassurance to buyer when status is INSUFFICIENT_TOKENS", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        let notifiedTokenOrder: any = null;

        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const mockAdminLogger = {
            updateOrderStatus: mock(async () => {}),
            notifyInsufficientTokens: mock(async (order: any) => {
                notifiedTokenOrder = order;
            })
        };

        const app = createWebhookApp({
            sender: mockSender,
            adminLogger: mockAdminLogger as any
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_tok_low",
                platform: "whatsapp",
                platformUserId: "628999@s.whatsapp.net",
                gamertag: "Steve",
                itemName: "Ultimate Rank",
                status: "INSUFFICIENT_TOKENS",
                message: "Insufficient tokens! Available: 2, Required: 22."
            })
        });

        expect(res.status).toBe(200);
        expect(mockAdminLogger.notifyInsufficientTokens).toHaveBeenCalled();
        expect(notifiedTokenOrder?.orderId).toBe("ord_tok_low");

        // 1 message sent to buyer (delay reassurance)
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.jid).toBe("628999@s.whatsapp.net");
        expect(sentMessages[0]?.text).toContain("restock");
        expect(sentMessages[0]?.text).toContain("admin");
    });

    it("should send buyer notification in English when getBuyerLanguage returns en", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];

        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const app = createWebhookApp({
            sender: mockSender,
            getBuyerLanguage: (_jid) => "en"
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_en_success",
                platform: "whatsapp",
                platformUserId: "628999@s.whatsapp.net",
                gamertag: "Steve",
                itemName: "Dragon Pet",
                status: "SUCCESS"
            })
        });

        expect(res.status).toBe(200);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.text).toContain("RECEIPT");
        expect(sentMessages[0]?.text).toContain("DELIVERED (GIFT SENT)");
        expect(sentMessages[0]?.text).toContain("Keep this Order ID to check order history.");
    });

    it("should send failure notice and Live Chat button on FAILED including player-not-found and web orders with WA number", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const sentButtonsList: Array<{ jid: string; payload: any }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            }),
            sendButtons: mock(async (jid: string, payload: any) => {
                sentButtonsList.push({ jid, payload });
            })
        };
        const state = new StateManager();
        const app = createWebhookApp({
            sender: mockSender,
            stateManager: state,
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_web_fail_1",
                platform: "web",
                platformUserId: "web:628111222333",
                gamertag: "InvalidTag999",
                itemName: "Dragon Pet",
                status: "FAILED",
                message: "Sorry, we can't find a player named InvalidTag999"
            })
        });

        expect(res.status).toBe(200);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.jid).toBe("628111222333@s.whatsapp.net");
        expect(sentMessages[0]?.text).toContain("PENGIRIMAN GAGAL");
        expect(sentButtonsList.length).toBe(1);
        expect(sentButtonsList[0]?.payload.buttons[0].id).toBe("btn_start_livechat_ord_web_fail_1");
        expect(state.getSession("628111222333@s.whatsapp.net").step).toBe("IDLE");
    });

    it("should ignore stale notifications with timestamp older than 5 minutes (300s)", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const app = createWebhookApp(mockSender);

        // Stale timestamp (10 minutes ago)
        const staleTimestamp = Date.now() - 600000;
        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_stale_123",
                platform: "whatsapp",
                platformUserId: "628111111111@s.whatsapp.net",
                gamertag: "Notch",
                itemName: "Ultimate Rank",
                status: "EXPIRED",
                message: "Payment window expired",
                timestamp: staleTimestamp
            })
        });

        expect(res.status).toBe(200);
        const json = (await res.json()) as { success: boolean; ignored?: boolean };
        expect(json.success).toBe(true);
        expect(json.ignored).toBe(true);
        // Sender should NOT have sent any message to customer
        expect(sentMessages.length).toBe(0);
    });

    it("should handle delayed payment arriving after QR expiration", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const app = createWebhookApp({
            sender: mockSender
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_delayed_123",
                platform: "whatsapp",
                platformUserId: "628123456789@s.whatsapp.net",
                gamertag: "Steve",
                itemName: "Dragon Pet",
                status: "FAILED",
                message: "Pembayaran diterima setelah QR kedaluwarsa (notifikasi GoPay terlambat)"
            })
        });

        expect(res.status).toBe(200);
        const json = (await res.json()) as { success: boolean; delayedPayment?: boolean };
        expect(json.success).toBe(true);
        expect(json.delayedPayment).toBe(true);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.text).toContain("MENUNGGU KONFIRMASI");
    });

    it("should handle ineligible upgrade when player does not have Hive+ rank", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const app = createWebhookApp({
            sender: mockSender
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_upgrade_fail",
                platform: "whatsapp",
                platformUserId: "6289999@s.whatsapp.net",
                gamertag: "Wellingsun",
                itemName: "Hive+ to Ultimate Upgrade",
                status: "FAILED",
                message: "Gifting 'Ultimate Rank' requires 22 tokens, but maximum allowed is 11 tokens. Recipient does not have Hive+ rank."
            })
        });

        expect(res.status).toBe(200);
        const json = (await res.json()) as { success: boolean; ineligibleUpgrade?: boolean };
        expect(json.success).toBe(true);
        expect(sentMessages[0]?.text).toContain("UPGRADE DITOLAK OLEH THE HIVE");
        expect(sentMessages[0]?.text).toContain("Wellingsun");
    });

    it("should update adminLogger but NOT notify buyer when silent is true", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };
        const updateOrderStatusMock = mock(async () => {});
        const mockAdminLogger = {
            updateOrderStatus: updateOrderStatusMock,
        } as any;

        const app = createWebhookApp({
            sender: mockSender,
            adminLogger: mockAdminLogger,
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ORD-SILENT-123",
                platform: "whatsapp",
                platformUserId: "6289999@s.whatsapp.net",
                gamertag: "OldBuyer",
                itemName: "Hive+ to Ultimate Upgrade",
                status: "SUCCESS",
                silent: true,
                message: "Order manually fulfilled by admin",
            })
        });

        expect(res.status).toBe(200);
        const json = (await res.json()) as { success: boolean; silent?: boolean };
        expect(json.success).toBe(true);
        expect(json.silent).toBe(true);
        expect(updateOrderStatusMock).toHaveBeenCalledTimes(1);
        expect(sentMessages.length).toBe(0); // Buyer must NEVER receive any message!
    });

    it("should send live chat button to buyer when status is FAILED or HELD and sendButtons is available", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const sentButtonsList: Array<{ jid: string; payload: any }> = [];

        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            }),
            sendButtons: mock(async (jid: string, payload: any) => {
                sentButtonsList.push({ jid, payload });
            })
        };

        const app = createWebhookApp({
            sender: mockSender
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_fail_button",
                platform: "whatsapp",
                platformUserId: "628999@s.whatsapp.net",
                gamertag: "Steve",
                itemName: "Dragon Pet",
                status: "FAILED",
                message: "Fatal connection error to The Hive Bedrock"
            })
        });

        expect(res.status).toBe(200);
        expect(sentMessages.length).toBe(1); // Standard status notification
        expect(sentButtonsList.length).toBe(1); // Live chat button follow-up
        expect(sentButtonsList[0]?.jid).toBe("628999@s.whatsapp.net");
        const btn = JSON.parse(sentButtonsList[0]?.payload.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
        expect(btn.id).toBe("btn_start_livechat_ord_fail_button");
        expect(btn.display_text).toContain("Mulai Live Chat");
    });

    it("POST /webhook/catalog-sync should clear poster cache and notify notifyJid with added items", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const sentButtonsList: Array<{ jid: string; payload: any }> = [];
        const onCatalogSynced = mock(() => {});

        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            }),
            sendButtons: mock(async (jid: string, payload: any) => {
                sentButtonsList.push({ jid, payload });
            })
        };

        const app = createWebhookApp({
            sender: mockSender,
            onCatalogSynced
        });

        const res = await app.request("/webhook/catalog-sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                success: true,
                updated: 52,
                added: ["Spring Dragon Pet", "Galaxy Hat"],
                tokens: 44,
                costumeTokens: 12,
                notifyJid: "120363413508967055@g.us",
                source: "manual",
                timestamp: Date.now()
            })
        });

        expect(res.status).toBe(200);
        const json = (await res.json()) as { success: boolean; notified?: boolean };
        expect(json.success).toBe(true);
        expect(json.notified).toBe(true);
        expect(onCatalogSynced).toHaveBeenCalledTimes(1);
        expect(sentButtonsList.length).toBe(0);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.jid).toBe("120363413508967055@g.us");
        expect(sentMessages[0]?.text).toContain("SINKRONISASI KATALOG SELESAI");
        expect(sentMessages[0]?.text).toContain("52 item");
        expect(sentMessages[0]?.text).toContain("Spring Dragon Pet");
        expect(sentMessages[0]?.text).toContain("Galaxy Hat");
        expect(sentMessages[0]?.text).toContain("44 Token");
        expect(sentMessages[0]?.text).toContain("https://dash-ihfeuba.zwush.store");
    });

    it("POST /webhook/catalog-sync should fallback to adminGroupJid when notifyJid is omitted", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const onCatalogSynced = mock(() => {});
        const mockAdminLogger = {
            getAdminGroupJid: () => "120363999@g.us",
            getLogGroupJid: () => "120363888@g.us"
        } as any;

        const app = createWebhookApp({
            sender: {
                sendMessage: mock(async (jid: string, text: string) => {
                    sentMessages.push({ jid, text });
                })
            },
            adminLogger: mockAdminLogger,
            onCatalogSynced
        });

        const res = await app.request("/webhook/catalog-sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                success: true,
                updated: 50,
                added: [],
                source: "weekly",
                timestamp: Date.now()
            })
        });

        expect(res.status).toBe(200);
        expect(onCatalogSynced).toHaveBeenCalledTimes(1);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.jid).toBe("120363999@g.us");
        expect(sentMessages[0]?.text).toContain("50 item");
        expect(sentMessages[0]?.text).toContain("Tidak ada item baru");
    });

    it("POST /webhook/catalog-sync should notify failure without clearing cache", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const onCatalogSynced = mock(() => {});

        const app = createWebhookApp({
            sender: {
                sendMessage: mock(async (jid: string, text: string) => {
                    sentMessages.push({ jid, text });
                })
            },
            onCatalogSynced
        });

        const res = await app.request("/webhook/catalog-sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                success: false,
                error: "Connection timed out after 1 attempt",
                notifyJid: "120363413508967055@g.us",
                timestamp: Date.now()
            })
        });

        expect(res.status).toBe(200);
        expect(onCatalogSynced).toHaveBeenCalledTimes(0);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.jid).toBe("120363413508967055@g.us");
        expect(sentMessages[0]?.text).toContain("SINKRONISASI KATALOG GAGAL");
        expect(sentMessages[0]?.text).toContain("Connection timed out after 1 attempt");
    });

    it("POST /webhook/account-login should send read-only text on success and failure", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const sentButtonsList: Array<{ jid: string; payload: any }> = [];
        const app = createWebhookApp({
            sender: {
                sendMessage: mock(async (jid: string, text: string) => {
                    sentMessages.push({ jid, text });
                }),
                sendButtons: mock(async (jid: string, payload: any) => {
                    sentButtonsList.push({ jid, payload });
                })
            }
        });

        const okRes = await app.request("/webhook/account-login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                success: true,
                loginId: "acc-1",
                gamertag: "ZwushGift03",
                tokens: 12,
                costumeTokens: 1,
                notifyJid: "120363@g.us",
                timestamp: Date.now()
            })
        });
        expect(okRes.status).toBe(200);
        expect(sentButtonsList.length).toBe(0);
        expect(sentMessages[0]?.text).toContain("ZwushGift03");
        expect(sentMessages[0]?.text).toContain("12 Token");
        expect(sentMessages[0]?.text).toContain("https://dash-ihfeuba.zwush.store");

        const failRes = await app.request("/webhook/account-login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                success: false,
                loginId: "acc-2",
                error: "Login timed out",
                notifyJid: "120363@g.us",
                timestamp: Date.now()
            })
        });
        expect(failRes.status).toBe(200);
        expect(sentButtonsList.length).toBe(0);
        expect(sentMessages[1]?.text).toContain("Login timed out");
        expect(sentMessages[1]?.text).toContain("https://dash-ihfeuba.zwush.store");
    });

    it("logs full web order lifecycle (PENDING_PAYMENT -> QUEUED -> SUCCESS) identically in ZwushLogs without leaking WA QR/guest spam", async () => {
        const groupMsgs: Array<{ jid: string; text: string }> = [];
        const groupEdits: string[] = [];
        const buyerButtons: Array<{ jid: string; text: string }> = [];
        const buyerTexts: Array<{ jid: string; text: string }> = [];
        const qrDeleteMock = mock(async () => {});

        const realLogger = new AdminGroupLogger("zwushlogs@g.us", {
            sendMessage: mock(async (jid: string, content: any) => {
                groupMsgs.push({ jid, text: typeof content === "string" ? content : (content?.text || "") });
                return { key: { id: `msg_${groupMsgs.length}`, remoteJid: jid, fromMe: true } };
            }),
            editMessage: mock(async (_jid: string, _key: any, newText: string) => {
                groupEdits.push(newText);
            }),
        });

        const app = createWebhookApp({
            sender: {
                sendMessage: mock(async (jid: string, text: string) => {
                    buyerTexts.push({ jid, text });
                }),
                sendButtons: mock(async (jid: string, payload: any) => {
                    buyerButtons.push({ jid, text: payload.text });
                }),
            },
            adminLogger: realLogger,
            qrDeleter: qrDeleteMock,
        });

        // 1. Web guest PENDING_PAYMENT -> creates ORDER BARU + action buttons in ZwushLogs, skips buyer message
        const r1 = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ORD-WEBG01",
                platform: "web",
                platformUserId: "web:guest",
                gamertag: "GuestSteve",
                itemName: "Hive+ Rank",
                totalNominal: 128444,
                status: "PENDING_PAYMENT",
                silent: true,
                timestamp: Date.now(),
            }),
        });
        expect(r1.status).toBe(200);
        expect(groupMsgs[0]?.text).toContain("ORDER BARU");
        expect(groupMsgs[0]?.text).toContain("#ORD-WEBG01");
        expect(groupMsgs[0]?.text).toContain("Web (Tanpa No. WA)");
        expect(groupMsgs[0]?.text).toContain("128.444");

        // 2. Web guest QUEUED & SUCCESS -> edits same ORDER BARU card in-place, skips buyer WA
        await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ORD-WEBG01",
                platform: "web",
                platformUserId: "web:guest",
                gamertag: "GuestSteve",
                itemName: "Hive+ Rank",
                totalNominal: 128444,
                status: "QUEUED",
                timestamp: Date.now(),
            }),
        });
        const r3 = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ORD-WEBG01",
                platform: "web",
                platformUserId: "web:guest",
                gamertag: "GuestSteve",
                itemName: "Hive+ Rank",
                totalNominal: 128444,
                status: "SUCCESS",
                timestamp: Date.now(),
            }),
        });
        expect(r3.status).toBe(200);
        expect(groupEdits.length).toBe(2);
        expect(groupEdits[1]).toContain("ORDER BARU");
        expect(groupEdits[1]).toContain("Selesai Dikirim (COMPLETED)");
        expect(buyerTexts.length).toBe(0);
        expect(buyerButtons.length).toBe(0);

        // 3. Web order with WhatsApp contact -> skips QUEUED & GIFTING, sends ONLY final receipt on SUCCESS
        const rQueuedWa = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ORD-WEBWA1",
                platform: "web",
                platformUserId: "web:6281234567890",
                gamertag: "WaSteve",
                itemName: "Dino Hat",
                totalNominal: 38123,
                status: "QUEUED",
                timestamp: Date.now(),
            }),
        });
        expect(rQueuedWa.status).toBe(200);
        expect(buyerTexts.length).toBe(0);

        const r4 = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ORD-WEBWA1",
                platform: "web",
                platformUserId: "web:6281234567890",
                gamertag: "WaSteve",
                itemName: "Dino Hat",
                totalNominal: 38123,
                originalPrice: 55000,
                basePrice: 38000,
                uniqueCode: 123,
                voucherCode: "HEMAT10",
                voucherDiscountNominal: 4000,
                pricing: {
                    officialTotalIdr: 55000,
                    storePriceIdr: 42000,
                    storeDiscountIdr: 13000,
                    storeDiscountPercent: 24,
                    voucherDiscountIdr: 4000,
                    creditAppliedIdr: 0,
                    uniqueCodeIdr: 123,
                    totalPaidIdr: 38123,
                    totalSavedIdr: 16877,
                    totalSavedPercent: 31,
                },
                createdAt: "2026-12-21T10:15:00.000Z",
                status: "SUCCESS",
                timestamp: Date.now(),
            }),
        });
        expect(r4.status).toBe(200);
        expect(buyerTexts.length).toBe(1);
        expect(buyerTexts[0]?.jid).toBe("6281234567890@s.whatsapp.net");
        expect(buyerTexts[0]?.text).toContain("=== ZWUSH STORE — BUKTI TRANSAKSI ===");
        expect(buyerTexts[0]?.text).toContain("Order ID     : ORD-WEBWA1");
        expect(buyerTexts[0]?.text).toContain("WhatsApp     : 6281234567890");
        expect(buyerTexts[0]?.text).toContain("Diskon Toko  : - Rp 13.000 (-24%)");
        expect(buyerTexts[0]?.text).toContain("Voucher (HEMAT10): - Rp 4.000");
        expect(buyerTexts[0]?.text).toContain("Kode Unik    : + Rp 123");
        expect(buyerTexts[0]?.text).toContain("Total Bayar  : Rp 38.123 (QRIS)");
        expect(buyerTexts[0]?.text).toContain("Total Hemat  : Rp 16.877 (31%)");
    });

    it("logs buyer refund requests to ZwushLogs via /webhook/refund-request and sends Selesai Refund button", async () => {
        const sentGroupPayloads: any[] = [];
        const mockSender: any = {
            sendMessage: mock(async () => {})
        };
        const mockLogger: any = {
            getLogGroupJid: () => "logs@g.us",
            getAdminGroupJid: () => "admins@g.us",
            notifyRefundRequest: mock(async (info: any) => {
                sentGroupPayloads.push(info);
            }),
            updateOrderStatus: mock(async () => {}),
        };

        const app = createWebhookApp({ sender: mockSender, adminLogger: mockLogger });

        const missingRes = await app.request("/webhook/refund-request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "No order id" }),
        });
        expect(missingRes.status).toBe(400);

        const okRes = await app.request("/webhook/refund-request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ORD-REF1",
                platform: "web",
                platformUserId: "web:guest",
                gamertag: "Steve",
                itemName: "Hive+ Rank",
                totalNominal: 128444,
                status: "FAILED",
                reason: "Sudah dimiliki",
                source: "Web (Ajukan Refund WA)",
                timestamp: Date.now(),
            }),
        });
        expect(okRes.status).toBe(200);
        const body = (await okRes.json()) as any;
        expect(body.success).toBe(true);
        expect(body.notified).toBe(true);
        expect(sentGroupPayloads.length).toBe(1);
        expect(sentGroupPayloads[0].orderId).toBe("ORD-REF1");
        expect(sentGroupPayloads[0].source).toBe("Web (Ajukan Refund WA)");
    });
});


