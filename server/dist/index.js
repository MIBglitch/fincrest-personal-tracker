"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
require("./env.js");
const app_js_1 = require("./app.js");
if (process.env.NODE_ENV === "production") {
    const required = ["DATABASE_URL", "CLIENT_URL", "RESEND_API_KEY", "EMAIL_FROM"];
    const missing = required.filter((key) => !process.env[key]?.trim());
    if (missing.length) {
        throw new Error(`Missing required production environment variables: ${missing.join(", ")}`);
    }
    const clientUrl = process.env.CLIENT_URL;
    try {
        const parsedClientUrl = new URL(clientUrl);
        if (parsedClientUrl.protocol !== "https:" || parsedClientUrl.origin !== clientUrl) {
            throw new Error();
        }
    }
    catch {
        throw new Error("CLIENT_URL must be an HTTPS origin without a trailing slash in production");
    }
}
const port = Number(process.env.PORT ?? 4000);
app_js_1.app.listen(port, () => console.log(`FINCREST API listening on http://localhost:${port}`));
function nextOccurrence(date, frequency) {
    const next = new Date(date);
    if (frequency === "DAILY")
        next.setUTCDate(next.getUTCDate() + 1);
    if (frequency === "WEEKLY")
        next.setUTCDate(next.getUTCDate() + 7);
    if (frequency === "MONTHLY")
        next.setUTCMonth(next.getUTCMonth() + 1);
    if (frequency === "QUARTERLY")
        next.setUTCMonth(next.getUTCMonth() + 3);
    if (frequency === "YEARLY")
        next.setUTCFullYear(next.getUTCFullYear() + 1);
    return next;
}
async function processRecurringTransactions() {
    const due = await app_js_1.prisma.recurringTransaction.findMany({
        where: { status: "ACTIVE", nextRun: { lte: new Date() } },
    });
    for (const recurrence of due) {
        await app_js_1.prisma.$transaction(async (tx) => {
            const key = `recurring:${recurrence.id}:${recurrence.nextRun.toISOString()}`;
            const existing = await tx.transaction.findFirst({ where: { idempotencyKey: key, userId: recurrence.userId } });
            if (existing)
                return;
            await tx.transaction.create({
                data: {
                    userId: recurrence.userId,
                    accountId: recurrence.accountId,
                    categoryId: recurrence.categoryId,
                    type: recurrence.type,
                    description: recurrence.description,
                    amount: recurrence.amount,
                    date: recurrence.nextRun,
                    paymentMethod: recurrence.paymentMethod,
                    idempotencyKey: key,
                },
            });
            await tx.financialAccount.update({
                where: { id: recurrence.accountId },
                data: { currentBalance: recurrence.type === "INCOME" ? { increment: recurrence.amount } : { decrement: recurrence.amount } },
            });
            await tx.recurringTransaction.update({
                where: { id: recurrence.id },
                data: { lastRun: recurrence.nextRun, nextRun: nextOccurrence(recurrence.nextRun, recurrence.frequency) },
            });
        });
    }
}
setInterval(() => {
    void processRecurringTransactions().catch((error) => console.error("Recurring transaction job failed", error));
}, 60 * 60 * 1000);
