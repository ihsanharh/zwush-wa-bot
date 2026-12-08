import { describe, expect, it } from "bun:test";
import {
    t,
    formatRupiah,
    formatCurrency,
    formatStatusNotification,
    formatStatusText
} from "../src/i18n";
import type { OrderNotificationPayload } from "../src/types";

describe("i18n Module", () => {
    it("should format rupiah properly", () => {
        expect(formatRupiah(25000)).toBe("Rp 25.000");
        expect(formatRupiah(55012)).toBe("Rp 55.012");
    });

    it("should format all QRIS partner currencies correctly", () => {
        expect(formatCurrency(25000, "IDR")).toBe("Rp 25.000");
        expect(formatCurrency(2.49, "USD")).toBe("$2.49");
        expect(formatCurrency(18, "CNY")).toBe("¥18");
        expect(formatCurrency(229, "INR")).toBe("₹229");
        expect(formatCurrency(10.5, "MYR")).toBe("RM 10.50");
        expect(formatCurrency(3.5, "SGD")).toBe("S$3.50");
        expect(formatCurrency(89, "THB")).toBe("฿89");
        expect(formatCurrency(350, "JPY")).toBe("¥350");
        expect(formatCurrency(3200, "KRW")).toBe("₩3.200");
        expect(formatCurrency(120.5, "PHP")).toBe("₱120.50");
        expect(formatCurrency(2.49, "EUR")).toBe("€2.49");
    });


    it("should provide Indonesian support texts by default", () => {
        const text = t("helpMessage", "id");
        expect(text).toContain("BANTUAN ZWUSH STORE");
        expect(text).toContain("Live Chat");
        expect(text).toContain("zwush.store");
        expect(text).toContain("admin");
    });

    it("should provide English support texts when lang is en", () => {
        const text = t("helpMessage", "en");
        expect(text).toContain("ZWUSH STORE HELP");
        expect(text).toContain("Live Chat");
        expect(text).toContain("zwush.store");
        expect(text).toContain("admin team");
    });

    it("should append admin panel section to helpMessage when isAdmin is true", () => {
        const idText = t("helpMessage", "id", { isAdmin: true });
        expect(idText).toContain("PANEL KHUSUS ADMIN");
        expect(idText).toContain("Mention (@) bot");

        const enText = t("helpMessage", "en", { isAdmin: true });
        expect(enText).toContain("ADMIN PANEL");
        expect(enText).toContain("Mention (@)");
    });

    it("should format status notification in Indonesian and English", () => {
        const payload: OrderNotificationPayload = {
            orderId: "ORD-99",
            platform: "whatsapp",
            platformUserId: "628111@s.whatsapp.net",
            gamertag: "Steve123",
            itemName: "Dragon Pet",
            status: "SUCCESS"
        };

        const idMsg = formatStatusNotification(payload, "id");
        expect(idMsg).toContain("PESANAN BERHASIL DIKIRIM");
        expect(idMsg).toContain("Steve123");

        const enMsg = formatStatusNotification(payload, "en");
        expect(enMsg).toContain("ORDER DELIVERED SUCCESSFULLY");
        expect(enMsg).toContain("Steve123");
    });

    it("should format order status lookup text cleanly", () => {
        const textId = formatStatusText(
            {
                id: "ORD-123ABC",
                itemName: "Hive+ Rank",
                gamertag: "Steve",
                status: "SUCCESS",
                totalNominal: 128000
            },
            "id"
        );
        expect(textId).toContain("STATUS PESANAN #ORD-123ABC");
        expect(textId).toContain("Hive+ Rank");
        expect(textId).toContain("Rp 128.000");

        const textEn = formatStatusText(
            {
                id: "ORD-123ABC",
                itemName: "Hive+ Rank",
                gamertag: "Steve",
                status: "QUEUED",
                totalNominal: 128000
            },
            "en"
        );
        expect(textEn).toContain("ORDER STATUS #ORD-123ABC");
        expect(textEn).toContain("Payment Received");
    });
});
