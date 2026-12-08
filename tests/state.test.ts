import { describe, expect, it } from "bun:test";
import { StateManager } from "../src/state";

describe("StateManager", () => {
    it("should return IDLE for fresh users", () => {
        const mgr = new StateManager();
        const session = mgr.getSession("user1@s.whatsapp.net");
        expect(session.step).toBe("IDLE");
    });

    it("should manage LIVE_CHAT lifecycle and never expire live chat on TTL", () => {
        const mgr = new StateManager(100); // 100ms TTL
        const jid = "liveuser@s.whatsapp.net";

        mgr.startLiveChat(jid, "ORD-LIVE1");
        const active = mgr.getSession(jid);
        expect(active.step).toBe("LIVE_CHAT");
        expect(active.liveChatOrderId).toBe("ORD-LIVE1");

        // Simulate > TTL passing: LIVE_CHAT must stay active
        active.lastUpdated = Date.now() - 5000;
        expect(mgr.getSession(jid).step).toBe("LIVE_CHAT");

        expect(mgr.findLiveChatUser("ORD-LIVE1")?.jid).toBe(jid);
        expect(mgr.getAllActiveLiveChats()).toEqual([{ jid, orderId: "ORD-LIVE1" }]);

        mgr.endLiveChat(jid);
        expect(mgr.getSession(jid).step).toBe("IDLE");
        expect(mgr.findLiveChatUser("ORD-LIVE1")).toBeUndefined();
    });

    it("should handle AWAITING_SUPPORT_CONFIRMATION cancellation", () => {
        const mgr = new StateManager();
        const jid = "support_wait@s.whatsapp.net";
        const session = mgr.getSession(jid);
        session.step = "AWAITING_SUPPORT_CONFIRMATION";
        session.pendingSupportOrderId = "ORD-SUP1";

        mgr.cancelSupportConsent(jid);
        expect(mgr.getSession(jid).step).toBe("IDLE");
        expect(mgr.getSession(jid).pendingSupportOrderId).toBeUndefined();
    });

    it("should reset non-LIVE_CHAT session if expired (> 5 minutes)", () => {
        const mgr = new StateManager(100);
        const jid = "user3@s.whatsapp.net";
        const session = mgr.getSession(jid);
        session.step = "AWAITING_SUPPORT_CONFIRMATION";
        session.lastUpdated = Date.now() - 200;

        expect(mgr.getSession(jid).step).toBe("IDLE");
    });

    it("should default to 5-minute TTL", () => {
        const mgr = new StateManager();
        const jid = "ttl_user@s.whatsapp.net";
        const session = mgr.getSession(jid);
        session.step = "AWAITING_SUPPORT_CONFIRMATION";

        session.lastUpdated = Date.now() - (4 * 60 * 1000 + 59 * 1000);
        expect(mgr.getSession(jid).step).toBe("AWAITING_SUPPORT_CONFIRMATION");

        session.lastUpdated = Date.now() - (5 * 60 * 1000 + 1000);
        expect(mgr.getSession(jid).step).toBe("IDLE");
    });

    it("should persist user language across sessions and defaults to id", () => {
        const mgr = new StateManager(100);
        const jid = "user_lang@s.whatsapp.net";

        expect(mgr.getLanguage(jid)).toBe("id");

        mgr.setLanguage(jid, "en");
        expect(mgr.getLanguage(jid)).toBe("en");
        expect(mgr.getSession(jid).language).toBe("en");

        mgr.clear(jid);
        expect(mgr.getSession(jid).step).toBe("IDLE");
        expect(mgr.getLanguage(jid)).toBe("en");
    });

    it("should purge stale sessions on cleanupExpiredSessions while preserving LIVE_CHAT", () => {
        const mgr = new StateManager(100);
        const jid1 = "user_stale@s.whatsapp.net";
        const session1 = mgr.getSession(jid1);
        session1.lastUpdated = Date.now() - 500;

        const liveJid = "user_live@s.whatsapp.net";
        mgr.startLiveChat(liveJid, "ORD-KEEP");
        mgr.getSession(liveJid).lastUpdated = Date.now() - 5000;

        mgr.cleanupExpiredSessions();
        expect(mgr.getSession(liveJid).step).toBe("LIVE_CHAT");
    });

    it("should isolate admin voucher and featured drafts per sender & chatJid", () => {
        const mgr = new StateManager();
        mgr.setAdminVoucherStep("admin1", "ADMIN_AWAITING_VOUCHER_CODE", { code: "ABC" }, "groupA");
        expect(mgr.getAdminVoucherStep("admin1", "groupA")).toBe("ADMIN_AWAITING_VOUCHER_CODE");
        expect(mgr.getAdminVoucherStep("admin1", "groupB")).toBeUndefined();

        mgr.setAdminFeaturedStep("admin1", "ADMIN_AWAITING_FEATURED_MESSAGE", { customMessage: "Promo" }, "groupA");
        expect(mgr.getAdminFeaturedStep("admin1", "groupA")).toBe("ADMIN_AWAITING_FEATURED_MESSAGE");
        expect(mgr.getAdminFeaturedDraft("admin1", "groupB")).toBeUndefined();
    });

    it("should persist maintenance mode setting across restarts via state file", () => {
        const testFilePath = "./.auth/test_maintenance_state.json";
        const mgr1 = new StateManager(5000, testFilePath);
        
        // Turn ON
        mgr1.setMaintenanceMode(true);
        expect(mgr1.isMaintenanceMode()).toBe(true);

        // Reload in new instance
        const mgr2 = new StateManager(5000, testFilePath);
        expect(mgr2.isMaintenanceMode()).toBe(true);

        // Turn OFF
        mgr2.setMaintenanceMode(false);
        expect(mgr2.isMaintenanceMode()).toBe(false);

        // Reload again in third instance
        const mgr3 = new StateManager(5000, testFilePath);
        expect(mgr3.isMaintenanceMode()).toBe(false);

        // Clean up test file
        try {
            const fs = require("node:fs");
            if (fs.existsSync(testFilePath)) fs.unlinkSync(testFilePath);
        } catch {}
    });
});
