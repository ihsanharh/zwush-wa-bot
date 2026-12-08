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
        expect(sentMessages[0]?.text).toContain("BERHASIL DIKIRIM");
    });

    it("should dispatch interactive quick-reply buttons (Beli Lagi & Riwayat Pesanan) on SUCCESS when sender.sendButtons is provided", async () => {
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
            orderId: "ord_success_btns",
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
        expect(sentButtons.length).toBe(1);
        expect(sentMessages.length).toBe(0);
        expect(sentButtons[0]?.jid).toBe("628999999999@s.whatsapp.net");
        expect(sentButtons[0]?.payload.text).toContain("BERHASIL DIKIRIM");
        expect(sentButtons[0]?.payload.buttons.map((b: any) => b.id)).toEqual(["btn_buy_again_Viosca", "btn_history"]);
        expect(sentButtons[0]?.payload.buttons[0].text).toBe("Beli Lagi");
        expect(sentButtons[0]?.payload.buttons[1].text).toBe("Riwayat Pesanan");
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
    });

    it("should dispatch interactive quick-reply buttons (Beli Kosmetik & Riwayat Pesanan) on EXPIRED when sender.sendButtons is provided", async () => {
        const sentButtons: Array<{ jid: string; payload: any }> = [];
        const mockSender = {
            sendMessage: mock(async () => {}),
            sendButtons: mock(async (jid: string, payload: any) => {
                sentButtons.push({ jid, payload });
            })
        };

        const app = createWebhookApp({
            sender: mockSender
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_exp_btns",
                platform: "whatsapp",
                platformUserId: "628111111111@s.whatsapp.net",
                gamertag: "Notch",
                itemName: "Ultimate Rank",
                status: "EXPIRED",
                message: "Payment window expired"
            })
        });

        expect(res.status).toBe(200);
        expect(sentButtons.length).toBe(1);
        expect(sentButtons[0]?.jid).toBe("628111111111@s.whatsapp.net");
        expect(sentButtons[0]?.payload.text).toContain("KEDALUWARSA");
        expect(sentButtons[0]?.payload.buttons.map((b: any) => b.id)).toEqual(["btn_start_buying", "btn_history"]);
        expect(sentButtons[0]?.payload.buttons[0].text).toBe("Beli Kosmetik");
        expect(sentButtons[0]?.payload.buttons[1].text).toBe("Riwayat Pesanan");
    });

    it("should delete buyer QR message and notify buyer when status is QUEUED", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const deletedKeys: Array<{ jid: string; key: any }> = [];

        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };

        const mockQrDeleter = mock(async (jid: string, key: any) => {
            deletedKeys.push({ jid, key });
        });

        const app = createWebhookApp({
            sender: mockSender,
            qrDeleter: mockQrDeleter
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_paid",
                platform: "whatsapp",
                platformUserId: "628999@s.whatsapp.net",
                gamertag: "Steve",
                itemName: "Dragon Pet",
                status: "QUEUED",
                message: "Payment verified"
            })
        });

        expect(res.status).toBe(200);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.text).toContain("PEMBAYARAN DIVERIFIKASI");
        expect(mockQrDeleter).toHaveBeenCalled();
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
        expect(sentMessages[0]?.text).toContain("ORDER DELIVERED SUCCESSFULLY");
        expect(sentMessages[0]?.text).toContain("Mailbox / Gift Box");
    });

    it("should prompt buyer to re-enter gamertag when player not found (attempts <= 3)", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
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
                orderId: "ord_retry_1",
                platform: "whatsapp",
                platformUserId: "628111@s.whatsapp.net",
                gamertag: "InvalidTag999",
                itemName: "Dragon Pet",
                status: "FAILED",
                message: "Sorry, we can't find a player named InvalidTag999"
            })
        });

        expect(res.status).toBe(200);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.text).toContain("GAMERTAG TIDAK DITEMUKAN");
        expect(sentMessages[0]?.text).toContain("Percobaan 1 dari 3");
        expect(state.getSession("628111@s.whatsapp.net").step).toBe("AWAITING_RETRY_GAMERTAG");
    });

    it("should prompt buyer to contact admin when 3 attempts fail", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const mockSender = {
            sendMessage: mock(async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            })
        };
        const state = new StateManager();
        state.incrementOrderRetryAttempts("ord_retry_max");
        state.incrementOrderRetryAttempts("ord_retry_max");

        const app = createWebhookApp({
            sender: mockSender,
            stateManager: state,
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_retry_max",
                platform: "whatsapp",
                platformUserId: "628111@s.whatsapp.net",
                gamertag: "InvalidTag999",
                itemName: "Dragon Pet",
                status: "FAILED",
                message: "Sorry, we can't find a player named InvalidTag999"
            })
        });

        expect(res.status).toBe(200);
        expect(sentMessages.length).toBe(1);
        expect(sentMessages[0]?.text).toContain("SUDAH 3 KALI PERCOBAAN");
        expect(sentMessages[0]?.text).toContain("admin");
        expect(state.getSession("628111@s.whatsapp.net").step).toBe("IDLE");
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

    it("should clearActiveOrderId on FAILED status to unlock buyer checkout", async () => {
        const stateManager = new StateManager();
        const buyerJid = "628999@s.whatsapp.net";
        stateManager.setActiveOrderId(buyerJid, "ord_failed_lock");
        expect(stateManager.getActiveOrderId(buyerJid)).toBe("ord_failed_lock");

        const mockSender = {
            sendMessage: mock(async () => {}),
            sendButtons: mock(async () => {})
        };

        const app = createWebhookApp({
            sender: mockSender,
            stateManager
        });

        const res = await app.request("/webhook/order-update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                orderId: "ord_failed_lock",
                platform: "whatsapp",
                platformUserId: buyerJid,
                gamertag: "Steve",
                itemName: "Dragon Pet",
                status: "FAILED",
                message: "Fatal connection error to The Hive Bedrock"
            })
        });

        expect(res.status).toBe(200);
        expect(stateManager.getActiveOrderId(buyerJid)).toBeUndefined();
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
        expect(sentButtonsList.length).toBe(1);
        expect(sentButtonsList[0]?.jid).toBe("120363413508967055@g.us");
        expect(sentButtonsList[0]?.payload.text).toContain("SINKRONISASI KATALOG SELESAI");
        expect(sentButtonsList[0]?.payload.text).toContain("52 item");
        expect(sentButtonsList[0]?.payload.text).toContain("Spring Dragon Pet");
        expect(sentButtonsList[0]?.payload.text).toContain("Galaxy Hat");
        expect(sentButtonsList[0]?.payload.text).toContain("44 Token");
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

    it("POST /webhook/account-login should notify success and failure", async () => {
        const sentButtonsList: Array<{ jid: string; payload: any }> = [];
        const app = createWebhookApp({
            sender: {
                sendMessage: mock(async () => {}),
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
        expect(sentButtonsList[0]?.payload.text).toContain("ZwushGift03");
        expect(sentButtonsList[0]?.payload.text).toContain("12 Token");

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
        expect(sentButtonsList[1]?.payload.text).toContain("Login timed out");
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

        // 2. Web guest QUEUED & SUCCESS -> edits same ORDER BARU card in-place, skips buyer WA, skips qrDeleter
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
        expect(qrDeleteMock).not.toHaveBeenCalled();
        expect(buyerTexts.length).toBe(0);
        expect(buyerButtons.length).toBe(0);

        // 3. Web order with WhatsApp contact -> routes buyer receipt to 628...@s.whatsapp.net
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
                status: "SUCCESS",
                timestamp: Date.now(),
            }),
        });
        expect(r4.status).toBe(200);
        expect(buyerButtons.length).toBe(1);
        expect(buyerButtons[0]?.jid).toBe("6281234567890@s.whatsapp.net");
    });
});


