import { describe, expect, it, mock } from "bun:test";
import { handleAdminAction } from "../../src/handlers/adminActions";
import type { BotContext } from "../../src/handlers/message";
import { StateManager } from "../../src/state";

describe("Admin Action Handlers", () => {
    it("should handle btn_admin_paid by marking paid without duplicate retry", async () => {
        const sentTexts: string[] = [];
        const state = new StateManager();
        const mockClient = {
            markOrderPaid: mock(async () => ({ success: true })),
            reprocessOrder: mock(async () => ({ success: true }))
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            sendText: async (_jid: string, text: string) => {
                sentTexts.push(text);
            }
        } as any;

        const handled = await handleAdminAction(
            "123@g.us",
            "btn_admin_paid_ORD-101",
            "628123456789@s.whatsapp.net",
            true,
            "id",
            ctx
        );

        expect(handled).toBe(true);
        expect(mockClient.markOrderPaid).toHaveBeenCalledWith("ORD-101");
        expect(mockClient.reprocessOrder).not.toHaveBeenCalled();
        expect(sentTexts[0]).toContain("LUNAS");
    });

    it("should handle btn_admin_done by updating status to COMPLETED", async () => {
        const sentTexts: string[] = [];
        const state = new StateManager();
        const mockClient = {
            updateOrderStatus: mock(async () => ({ success: true }))
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            sendText: async (_jid: string, text: string) => {
                sentTexts.push(text);
            }
        } as any;

        const handled = await handleAdminAction(
            "123@g.us",
            "btn_admin_done_ORD-202",
            "628123456789@s.whatsapp.net",
            true,
            "id",
            ctx
        );

        expect(handled).toBe(true);
        expect(mockClient.updateOrderStatus).toHaveBeenCalledWith("ORD-202", "COMPLETED");
        expect(sentTexts[0]).toContain("diselesaikan");
    });

    it("should handle btn_admin_reprocess by immediately reprocessing non-gamertag failures", async () => {
        const sentTexts: string[] = [];
        const state = new StateManager();
        const mockClient = {
            reprocessOrder: mock(async () => ({ success: true })),
            getOrderStatus: mock(async () => ({ status: "FAILED", failureReason: "Connection timed out" }))
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            sendText: async (_jid: string, text: string) => {
                sentTexts.push(text);
            }
        } as any;

        const handled = await handleAdminAction(
            "123@g.us",
            "btn_admin_reprocess_ORD-303",
            "628123456789@s.whatsapp.net",
            true,
            "id",
            ctx
        );

        expect(handled).toBe(true);
        expect(mockClient.reprocessOrder).toHaveBeenCalledWith("ORD-303", { silent: true });
        expect(sentTexts[0]).toContain("dikirim ulang");
    });

    it("should handle btn_admin_solved by resolving live chat and resetting session", async () => {
        const sentTexts: Array<{ jid: string; text: string }> = [];
        const state = new StateManager();
        const userJid = "628999888777@s.whatsapp.net";
        state.startLiveChat(userJid, "ORD-FAIL-1");

        const ctx: BotContext = {
            client: {} as any,
            state,
            sendText: async (jid: string, text: string) => {
                sentTexts.push({ jid, text });
            }
        } as any;

        const handled = await handleAdminAction(
            "admin-group@g.us",
            `btn_admin_solved_${userJid}`,
            "admin@s.whatsapp.net",
            true,
            "id",
            ctx
        );

        expect(handled).toBe(true);
        expect(state.getSession(userJid).step).toBe("IDLE");
        expect(state.getSession(userJid).liveChatOrderId).toBeUndefined();
        // Sends buyer closing text
        expect(sentTexts.some((m) => m.jid === userJid)).toBe(true);
        // Sends admin confirmation
        expect(sentTexts.some((m) => m.jid === "admin-group@g.us")).toBe(true);
    });

    it("should handle standard CoreClient methods (markOrderAsPaid, manualCompleteOrder)", async () => {
        const sentTexts: string[] = [];
        const state = new StateManager();
        const mockClient = {
            markOrderAsPaid: mock(async () => ({ success: true })),
            manualCompleteOrder: mock(async () => ({ success: true })),
            retryOrder: mock(async () => ({ success: true }))
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            sendText: async (_jid: string, text: string) => {
                sentTexts.push(text);
            }
        } as any;

        await handleAdminAction("123@g.us", "btn_admin_paid_ORD-505", "6281@s.whatsapp.net", true, "id", ctx);
        expect(mockClient.markOrderAsPaid).toHaveBeenCalledWith("ORD-505");
        expect(mockClient.retryOrder).not.toHaveBeenCalled();

        await handleAdminAction("123@g.us", "btn_admin_done_ORD-606", "6281@s.whatsapp.net", true, "id", ctx);
        expect(mockClient.manualCompleteOrder).toHaveBeenCalledWith("ORD-606");
    });

    it("should reject btn_admin_paid when order is CANCELLED, EXPIRED, SUCCESS, or QUEUED", async () => {
        for (const status of ["CANCELLED", "EXPIRED", "SUCCESS", "QUEUED"]) {
            const sentTexts: string[] = [];
            const state = new StateManager();
            const mockClient = {
                markOrderAsPaid: mock(async () => ({ success: true })),
                getOrderStatus: mock(async () => ({ status }))
            } as any;

            const ctx: BotContext = {
                client: mockClient,
                state,
                sendText: async (_jid: string, text: string) => {
                    sentTexts.push(text);
                }
            } as any;

            const handled = await handleAdminAction("123@g.us", "btn_admin_paid_ORD-777", "6281@s.whatsapp.net", true, "id", ctx);
            expect(handled).toBe(true);
            expect(mockClient.markOrderAsPaid).not.toHaveBeenCalled();
            expect(sentTexts[0]).toContain("⚠️");
        }
    });

    it("should reject btn_admin_done when order is CANCELLED, EXPIRED, or SUCCESS", async () => {
        for (const status of ["CANCELLED", "EXPIRED", "SUCCESS"]) {
            const sentTexts: string[] = [];
            const state = new StateManager();
            const mockClient = {
                manualCompleteOrder: mock(async () => ({ success: true })),
                getOrderStatus: mock(async () => ({ status }))
            } as any;

            const ctx: BotContext = {
                client: mockClient,
                state,
                sendText: async (_jid: string, text: string) => {
                    sentTexts.push(text);
                }
            } as any;

            const handled = await handleAdminAction("123@g.us", "btn_admin_done_ORD-888", "6281@s.whatsapp.net", true, "id", ctx);
            expect(handled).toBe(true);
            expect(mockClient.manualCompleteOrder).not.toHaveBeenCalled();
            expect(sentTexts[0]).toContain("⚠️");
        }
    });

    it("should reject btn_admin_reprocess when order is CANCELLED, EXPIRED, SUCCESS, or PENDING_PAYMENT", async () => {
        for (const status of ["CANCELLED", "EXPIRED", "SUCCESS", "PENDING_PAYMENT"]) {
            const sentTexts: string[] = [];
            const state = new StateManager();
            const mockClient = {
                retryOrder: mock(async () => ({ success: true })),
                getOrderStatus: mock(async () => ({ status }))
            } as any;

            const ctx: BotContext = {
                client: mockClient,
                state,
                sendText: async (_jid: string, text: string) => {
                    sentTexts.push(text);
                }
            } as any;

            const handled = await handleAdminAction("123@g.us", "btn_admin_reprocess_ORD-999", "6281@s.whatsapp.net", true, "id", ctx);
            expect(handled).toBe(true);
            expect(mockClient.retryOrder).not.toHaveBeenCalled();
            expect(sentTexts[0]).toContain("⚠️");
        }
    });

    it("should allow admin btn_admin_cancel in ANY order state with force: true", async () => {
        for (const status of [
            "PENDING_PAYMENT",
            "QUEUED",
            "GIFTING",
            "INSUFFICIENT_TOKENS",
            "FAILED",
            "EXCHANGED",
            "SUCCESS",
            "CANCELLED"
        ]) {
            const sentTexts: string[] = [];
            const state = new StateManager();
            const mockClient = {
                cancelOrder: mock(async () => ({ success: true })),
                getOrderStatus: mock(async () => ({ status }))
            } as any;

            const ctx: BotContext = {
                client: mockClient,
                state,
                sendText: async (_jid: string, text: string) => {
                    sentTexts.push(text);
                }
            } as any;

            const handled = await handleAdminAction("123@g.us", "btn_admin_cancel_ORD-444", "6281@s.whatsapp.net", true, "id", ctx);
            expect(handled).toBe(true);
            expect(mockClient.cancelOrder).toHaveBeenCalledWith(
                "ORD-444",
                "Cancelled by admin via WhatsApp",
                { force: true }
            );
            expect(sentTexts[0]).toContain("ORD-444");
        }
    });

    it("should send retry button to admin group and live chat button to buyer when reprocess/retry fails", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const sentButtonsList: Array<{ jid: string; payload: any }> = [];
        const state = new StateManager();
        const buyerJid = "628999555666@s.whatsapp.net";

        const mockClient = {
            retryOrder: mock(async () => {
                throw new Error("The Hive server timeout / fatal connection");
            }),
            getOrderStatus: mock(async () => ({
                orderId: "ORD-909",
                platformUserId: buyerJid,
                itemName: "Cape",
                gamertag: "Alex"
            }))
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            sendText: async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            },
            sendButtons: async (jid: string, payload: any) => {
                sentButtonsList.push({ jid, payload });
            }
        } as any;

        await handleAdminAction("admin@g.us", "btn_admin_reprocess_ORD-909", "628admin@s.whatsapp.net", true, "id", ctx);

        // Group should receive retry button
        const groupBtns = sentButtonsList.find((b) => b.jid === "admin@g.us");
        expect(groupBtns).toBeDefined();
        const retryParam = JSON.parse(groupBtns?.payload.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
        expect(retryParam.id).toBe("btn_admin_reprocess_ORD-909");
        expect(retryParam.display_text).toBe("Retry");

        // Buyer should receive live chat button
        const buyerBtns = sentButtonsList.find((b) => b.jid === buyerJid);
        expect(buyerBtns).toBeDefined();
        const chatParam = JSON.parse(buyerBtns?.payload.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
        expect(chatParam.id).toBe("btn_start_livechat_ORD-909");
        expect(chatParam.display_text).toContain("Mulai Live Chat");
    });

    it("should reprocess order directly when retrying a player-not-found order without prompting buyer over WA", async () => {
        const sentMessages: Array<{ jid: string; text: string }> = [];
        const sentButtonsList: Array<{ jid: string; payload: any }> = [];
        const state = new StateManager();
        const adminJid = "628admin@s.whatsapp.net";
        const buyerJid = "628buyer@s.whatsapp.net";
        const groupJid = "admin@g.us";

        const mockClient = {
            getOrderStatus: mock(async () => ({
                status: "FAILED",
                gamertag: "TypoPlayer",
                itemName: "Hive+ Rank",
                platformUserId: buyerJid,
                failureReason: "Can't find a player named TypoPlayer"
            })),
            retryOrder: mock(async () => ({ success: true, orderId: "ORD-505", status: "QUEUED" }))
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            sendText: async (jid: string, text: string) => {
                sentMessages.push({ jid, text });
            },
            sendButtons: async (jid: string, payload: any) => {
                sentButtonsList.push({ jid, payload });
            }
        } as any;

        const handled = await handleAdminAction(groupJid, "btn_admin_reprocess_ORD-505", adminJid, true, "id", ctx);
        expect(handled).toBe(true);
        expect(mockClient.retryOrder).toHaveBeenCalledWith("ORD-505", { silent: true });
        expect(state.getSession(buyerJid).step).toBe("IDLE");
        expect(sentMessages.some((m) => m.jid === buyerJid)).toBe(false);
        expect(sentMessages.some((m) => m.jid === groupJid)).toBe(true);
    });

    it("should list accounts, select an account, refresh single account, and confirm/remove account", async () => {
        const sentTexts: string[] = [];
        const sentLists: any[] = [];
        const sentButtons: any[] = [];
        const state = new StateManager();

        const acc = {
            id: "acc-wush",
            gamertag: "wushwushz",
            tokenBalance: 0,
            costumeTokens: 0,
            status: "DRAINED" as const,
            lastUsedAt: null,
            lastSyncedAt: null
        };

        const mockClient = {
            getAccounts: mock(async () => ({
                success: true,
                totalTokens: 12,
                totalCostumeTokens: 5,
                accounts: [acc]
            })),
            refreshAccount: mock(async () => ({
                success: true,
                account: { ...acc, tokenBalance: 20, status: "ACTIVE" }
            })),
            deleteAccount: mock(async () => ({
                success: true,
                deletedId: "acc-wush",
                gamertag: "wushwushz"
            }))
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            sendText: async (_jid: string, text: string) => {
                sentTexts.push(text);
            },
            sendList: async (_jid: string, payload: any) => {
                sentLists.push(payload);
            },
            sendButtons: async (_jid: string, payload: any) => {
                sentButtons.push(payload);
            }
        } as any;

        // 1a. In group chat, admin_panel_accounts sends Quick-Reply buttons (NOT sendList) with Select Account
        await handleAdminAction("admin@g.us", "admin_panel_accounts", "628admin@s.whatsapp.net", true, "id", ctx);
        expect(sentLists.length).toBe(0);
        expect(sentButtons.length).toBe(1);
        expect(sentButtons[0].buttons.map((b: any) => b.id)).toEqual([
            "admin_account_pick_page_1",
            "admin_account_refresh_all",
            "admin_account_add"
        ]);

        // 1b. Clicking admin_account_pick_page_1 shows selectable account buttons
        await handleAdminAction("admin@g.us", "admin_account_pick_page_1", "628admin@s.whatsapp.net", true, "id", ctx);
        expect(sentButtons[1].buttons.map((b: any) => b.id)).toEqual([
            "admin_account_select_acc-wush",
            "admin_panel_accounts"
        ]);

        // 1c. In private chat, admin_panel_accounts opens interactive list when sendList is present
        await handleAdminAction("628admin@s.whatsapp.net", "admin_panel_accounts", "628admin@s.whatsapp.net", false, "id", ctx);
        expect(sentLists.length).toBe(1);
        expect(sentLists[0].listMessage.sections[1].rows[0].rowId).toBe("admin_account_select_acc-wush");

        // 2. admin_account_select_ shows Refresh Account & Remove Account buttons
        await handleAdminAction("admin@g.us", "admin_account_select_acc-wush", "628admin@s.whatsapp.net", true, "id", ctx);
        expect(sentButtons[2].buttons.map((b: any) => b.id)).toEqual([
            "admin_account_refresh_acc-wush",
            "admin_account_delete_confirm_acc-wush",
            "admin_panel_accounts"
        ]);

        // 3. admin_account_refresh_<id> refreshes only that single account
        await handleAdminAction("admin@g.us", "admin_account_refresh_acc-wush", "628admin@s.whatsapp.net", true, "id", ctx);
        expect(mockClient.refreshAccount).toHaveBeenCalledWith("acc-wush");
        expect(sentButtons[3].text).toContain("20 Token");

        // 4. admin_account_delete_confirm_ prompts confirmation before calling deleteAccount
        await handleAdminAction("admin@g.us", "admin_account_delete_confirm_acc-wush", "628admin@s.whatsapp.net", true, "id", ctx);
        expect(mockClient.deleteAccount).not.toHaveBeenCalled();
        expect(sentButtons[4].buttons[0].id).toBe("admin_account_delete_acc-wush");

        // 5. admin_account_delete_ removes account
        await handleAdminAction("admin@g.us", "admin_account_delete_acc-wush", "628admin@s.whatsapp.net", true, "id", ctx);
        expect(mockClient.deleteAccount).toHaveBeenCalledWith("acc-wush");
        expect(sentButtons[5].text).toContain("wushwushz");
    });

    it("should handle btn_admin_refund_ by calling markOrderRefunded and updating adminLogger to REFUNDED", async () => {
        const sentTexts: string[] = [];
        const loggerUpdates: Array<{ orderId: string; status: string }> = [];
        const state = new StateManager();
        const mockClient = {
            getOrderStatus: mock(async () => ({
                success: true,
                order: {
                    id: "ORD-RF55",
                    status: "CANCELLED",
                    itemName: "Hive+ Rank",
                    gamertag: "Steve",
                    totalNominal: 128000,
                    platformUserId: "web:guest",
                },
            })),
            markOrderRefunded: mock(async (orderId: string, note?: string) => ({
                success: true,
                orderId,
                status: "REFUNDED",
                itemName: "Hive+ Rank",
                gamertag: "Steve",
                totalNominal: 128000,
                refundNote: note || "Refund selesai",
            })),
        } as any;

        const ctx: BotContext = {
            client: mockClient,
            state,
            adminLogger: {
                updateOrderStatus: mock(async (orderId: string, status: string) => {
                    loggerUpdates.push({ orderId, status });
                }),
            } as any,
            sendText: async (_jid: string, text: string) => {
                sentTexts.push(text);
            },
        } as any;

        const handled = await handleAdminAction(
            "logs@g.us",
            "btn_admin_refund_ORD-RF55::Dana kembali via QRIS",
            "628admin@s.whatsapp.net",
            true,
            "id",
            ctx
        );

        expect(handled).toBe(true);
        expect(mockClient.markOrderRefunded).toHaveBeenCalledWith("ORD-RF55", "Dana kembali via QRIS", { silent: false });
        expect(loggerUpdates).toEqual([{ orderId: "ORD-RF55", status: "REFUNDED" }]);
        expect(sentTexts[0]).toContain("SUDAH DI-REFUND");
    });
});
