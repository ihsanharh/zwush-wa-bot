import { describe, expect, it } from "bun:test";
import {
    t,
    formatRupiah,
    formatCurrency,
    formatFinalReceipt,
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
        expect(formatCurrency(350, "JPY")).toBe("¥350");
        expect(formatCurrency(3200, "KRW")).toBe("₩3.200");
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
        expect(idMsg).toContain("BUKTI TRANSAKSI");
        expect(idMsg).toContain("BERHASIL (GIFT TERKIRIM)");
        expect(idMsg).toContain("Steve123");

        const enMsg = formatStatusNotification(payload, "en");
        expect(enMsg).toContain("RECEIPT");
        expect(enMsg).toContain("DELIVERED (GIFT SENT)");
        expect(enMsg).toContain("Steve123");
    });

    it("should format complete web-matching final receipt with pricing breakdown and WIB timestamp", () => {
        const receipt = formatFinalReceipt(
            {
                orderId: "ORD-REC123",
                platform: "web",
                platformUserId: "web:628111222333",
                gamertag: "Steve123",
                itemName: "Hive+ Rank",
                totalNominal: 79124,
                voucherCode: "VIP10",
                createdAt: "2026-12-21T10:00:00.000Z",
                pricing: {
                    officialTotalIdr: 120000,
                    storePriceIdr: 90000,
                    storeDiscountIdr: 30000,
                    storeDiscountPercent: 25,
                    voucherDiscountIdr: 11000,
                    creditAppliedIdr: 0,
                    uniqueCodeIdr: 124,
                    totalPaidIdr: 79124,
                    totalSavedIdr: 40876,
                    totalSavedPercent: 34,
                },
                status: "SUCCESS",
            },
            "id"
        );

        expect(receipt.startsWith("```\n")).toBe(true);
        expect(receipt).toContain("=== ZWUSH STORE — BUKTI TRANSAKSI ===");
        expect(receipt).toContain("WIB");
        expect(receipt).toContain("Item         : Hive+ Rank");
        expect(receipt).toContain("Gamertag     : Steve123");
        expect(receipt).toContain("WhatsApp     : 628111222333");
        expect(receipt).toContain("Harga Hive   : Rp 120.000");
        expect(receipt).toContain("Diskon Toko  : - Rp 30.000 (-25%)");
        expect(receipt).toContain("Voucher (VIP10): - Rp 11.000");
        expect(receipt).toContain("Kode Unik    : + Rp 124");
        expect(receipt).toContain("Total Bayar  : Rp 79.124 (QRIS)");
        expect(receipt).toContain("Total Hemat  : Rp 40.876 (34%)");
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
