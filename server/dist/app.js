"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.app = exports.prisma = void 0;
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const zod_1 = require("zod");
const client_1 = require("@prisma/client");
exports.prisma = new client_1.PrismaClient();
exports.app = (0, express_1.default)();
const usingDatabase = Boolean(process.env.DATABASE_URL);
const memoryUsers = new Map();
const memorySessions = new Map();
const memoryResetTokens = new Map();
const memoryAccounts = new Map();
const memoryTransactions = new Map();
exports.app.set("trust proxy", 1);
exports.app.use((0, helmet_1.default)());
exports.app.use((0, cors_1.default)({ origin: process.env.CLIENT_URL ?? "http://localhost:5173", credentials: true }));
exports.app.use(express_1.default.json({ limit: "1mb" }));
exports.app.use((0, cookie_parser_1.default)());
const authLimiter = (0, express_rate_limit_1.default)({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const cookieName = "finora_session";
const hashToken = (token) => node_crypto_1.default.createHash("sha256").update(token).digest("hex");
async function requireUser(req, res, next) {
    const token = req.cookies[cookieName];
    if (!token)
        return res.status(401).json({ error: "Authentication required" });
    if (!usingDatabase) {
        const session = memorySessions.get(hashToken(token));
        if (!session || session.expiresAt < new Date())
            return res.status(401).json({ error: "Session expired" });
        const user = memoryUsers.get(session.userId);
        if (!user)
            return res.status(401).json({ error: "Session expired" });
        res.locals.user = user;
        return next();
    }
    const session = await exports.prisma.session.findUnique({
        where: { tokenHash: hashToken(token) },
        include: {
            user: {
                select: {
                    id: true,
                    name: true,
                    email: true,
                    preferredCurrency: true,
                    timezone: true,
                    dateFormat: true,
                    theme: true,
                    notificationPreferences: true,
                },
            },
        },
    });
    if (!session || session.expiresAt < new Date()) {
        if (session)
            await exports.prisma.session.delete({ where: { id: session.id } });
        return res.status(401).json({ error: "Session expired" });
    }
    res.locals.user = session.user;
    next();
}
const money = zod_1.z.coerce.number().finite().positive();
const registerSchema = zod_1.z.object({
    name: zod_1.z.string().trim().min(2).max(100),
    email: zod_1.z.string().trim().email().toLowerCase(),
    password: zod_1.z.string().min(8).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/),
    preferredCurrency: zod_1.z.enum(["NGN", "USD", "GBP", "EUR"]).default("NGN")
});
const resetPasswordSchema = zod_1.z.object({
    token: zod_1.z.string().regex(/^[a-f0-9]{64}$/),
    password: zod_1.z.string().min(8).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/),
});
async function sendPasswordResetEmail(email, resetUrl) {
    const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            from: process.env.EMAIL_FROM,
            to: [email],
            subject: "Reset your FINCREST password",
            html: `<p>We received a request to reset your FINCREST password.</p><p><a href="${resetUrl}">Reset password</a></p><p>This link expires in 30 minutes. If you did not request this, you can ignore this email.</p>`,
        }),
    });
    if (!response.ok)
        throw Object.assign(new Error("Password reset email delivery failed"), { status: 502 });
}
exports.app.get("/api/health", async (_req, res, next) => {
    try {
        if (process.env.NODE_ENV === "production" && usingDatabase) {
            await exports.prisma.$queryRaw `SELECT 1`;
        }
        res.json({ status: "ok", service: "fincrest-api" });
    }
    catch (error) {
        next(error);
    }
});
exports.app.post("/api/auth/forgot-password", authLimiter, async (req, res, next) => {
    try {
        const { email } = zod_1.z.object({ email: zod_1.z.string().trim().email().toLowerCase() }).parse(req.body);
        if (process.env.NODE_ENV === "production" && (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM)) {
            return res.status(503).json({ error: "Password reset email is not configured" });
        }
        const user = usingDatabase
            ? await exports.prisma.user.findUnique({ where: { email } })
            : [...memoryUsers.values()].find((entry) => entry.email === email);
        let developmentResetToken;
        if (user) {
            const token = node_crypto_1.default.randomBytes(32).toString("hex");
            const tokenHash = hashToken(token);
            const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
            if (usingDatabase) {
                await exports.prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
                await exports.prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt } });
            }
            else {
                for (const [hash, entry] of memoryResetTokens) {
                    if (entry.userId === user.id)
                        memoryResetTokens.delete(hash);
                }
                memoryResetTokens.set(tokenHash, { userId: user.id, expiresAt });
            }
            const resetUrl = new URL(`/reset-password?token=${token}`, process.env.CLIENT_URL ?? "http://localhost:5173").toString();
            if (process.env.NODE_ENV === "production")
                await sendPasswordResetEmail(user.email, resetUrl);
            else
                developmentResetToken = token;
        }
        const response = {
            message: "If an account exists for that email, password reset instructions have been sent.",
        };
        if (developmentResetToken)
            response.developmentResetToken = developmentResetToken;
        res.json(response);
    }
    catch (error) {
        next(error);
    }
});
exports.app.post("/api/auth/reset-password", authLimiter, async (req, res, next) => {
    try {
        const data = resetPasswordSchema.parse(req.body);
        const tokenHash = hashToken(data.token);
        const now = new Date();
        const passwordHash = await bcryptjs_1.default.hash(data.password, 12);
        if (!usingDatabase) {
            const reset = memoryResetTokens.get(tokenHash);
            if (!reset || reset.expiresAt <= now)
                return res.status(400).json({ error: "Reset link is invalid or expired" });
            const user = memoryUsers.get(reset.userId);
            if (!user)
                return res.status(400).json({ error: "Reset link is invalid or expired" });
            user.passwordHash = passwordHash;
            memoryUsers.set(user.id, user);
            memoryResetTokens.delete(tokenHash);
            for (const [hash, session] of memorySessions) {
                if (session.userId === user.id)
                    memorySessions.delete(hash);
            }
            return res.json({ success: true });
        }
        const reset = await exports.prisma.passwordResetToken.findUnique({ where: { tokenHash } });
        if (!reset || reset.usedAt || reset.expiresAt <= now)
            return res.status(400).json({ error: "Reset link is invalid or expired" });
        await exports.prisma.$transaction(async (tx) => {
            const claimed = await tx.passwordResetToken.updateMany({
                where: { id: reset.id, usedAt: null, expiresAt: { gt: now } },
                data: { usedAt: now },
            });
            if (!claimed.count)
                throw Object.assign(new Error("Reset link is invalid or expired"), { status: 400 });
            await tx.user.update({ where: { id: reset.userId }, data: { passwordHash } });
            await tx.session.deleteMany({ where: { userId: reset.userId } });
        });
        res.json({ success: true });
    }
    catch (error) {
        next(error);
    }
});
exports.app.post("/api/auth/register", authLimiter, async (req, res, next) => {
    try {
        const data = registerSchema.parse(req.body);
        if (!usingDatabase) {
            if ([...memoryUsers.values()].some((user) => user.email === data.email))
                return res.status(409).json({ error: "Email is already registered" });
            const passwordHash = await bcryptjs_1.default.hash(data.password, 12);
            const id = node_crypto_1.default.randomUUID();
            const user = {
                id,
                name: data.name,
                email: data.email,
                passwordHash,
                preferredCurrency: data.preferredCurrency,
                avatarDataUrl: null,
                theme: "dark",
                timezone: "Africa/Lagos",
                dateFormat: "DD/MM/YYYY",
            };
            memoryUsers.set(id, user);
            const token = node_crypto_1.default.randomBytes(32).toString("hex");
            memorySessions.set(hashToken(token), { userId: id, expiresAt: new Date(Date.now() + 30 * 86400000) });
            res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
            return res.status(201).json({ user: { id, name: data.name, email: data.email, preferredCurrency: data.preferredCurrency } });
        }
        if (await exports.prisma.user.findUnique({ where: { email: data.email } }))
            return res.status(409).json({ error: "Email is already registered" });
        const passwordHash = await bcryptjs_1.default.hash(data.password, 12);
        const user = await exports.prisma.user.create({ data: { name: data.name, email: data.email, passwordHash, preferredCurrency: data.preferredCurrency } });
        const token = node_crypto_1.default.randomBytes(32).toString("hex");
        await exports.prisma.session.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400000) } });
        res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
        res.status(201).json({ user: { id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency } });
    }
    catch (error) {
        next(error);
    }
});
exports.app.post("/api/auth/login", authLimiter, async (req, res, next) => {
    try {
        const data = zod_1.z.object({ email: zod_1.z.string().email(), password: zod_1.z.string().min(1) }).parse(req.body);
        if (!usingDatabase) {
            const user = [...memoryUsers.values()].find((entry) => entry.email === data.email.toLowerCase());
            if (!user || !(await bcryptjs_1.default.compare(data.password, user.passwordHash)))
                return res.status(401).json({ error: "Invalid email or password" });
            const token = node_crypto_1.default.randomBytes(32).toString("hex");
            memorySessions.set(hashToken(token), { userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400000) });
            res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
            return res.json({ user: { id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency } });
        }
        const user = await exports.prisma.user.findUnique({ where: { email: data.email.toLowerCase() } });
        if (!user || !(await bcryptjs_1.default.compare(data.password, user.passwordHash)))
            return res.status(401).json({ error: "Invalid email or password" });
        const token = node_crypto_1.default.randomBytes(32).toString("hex");
        await exports.prisma.session.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400000) } });
        res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
        res.json({ user: { id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency } });
    }
    catch (error) {
        next(error);
    }
});
exports.app.post("/api/auth/logout", async (req, res, next) => {
    const token = req.cookies[cookieName];
    if (!usingDatabase) {
        if (token)
            memorySessions.delete(hashToken(token));
        res.clearCookie(cookieName);
        return res.json({ success: true });
    }
    try {
        if (token)
            await exports.prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
        res.clearCookie(cookieName);
        res.json({ success: true });
    }
    catch (error) {
        next(error);
    }
});
exports.app.get("/api/auth/me", requireUser, async (_req, res) => {
    const user = res.locals.user;
    if (!usingDatabase) {
        return res.json({
            id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency,
            timezone: user.timezone, dateFormat: user.dateFormat, theme: user.theme, avatarDataUrl: user.avatarDataUrl,
        });
    }
    const profile = await exports.prisma.user.findUnique({
        where: { id: user.id },
        select: {
            id: true,
            name: true,
            email: true,
            preferredCurrency: true,
            timezone: true,
            dateFormat: true,
            theme: true,
            avatarDataUrl: true,
        },
    });
    if (!profile)
        return res.status(404).json({ error: "User not found" });
    res.json(profile);
});
exports.app.use(requireUser);
exports.app.get("/api/accounts", async (_req, res) => {
    if (!usingDatabase)
        return res.json(memoryAccounts.get(res.locals.user.id) ?? []);
    res.json(await exports.prisma.financialAccount.findMany({ where: { userId: res.locals.user.id, archived: false }, orderBy: { createdAt: "desc" } }));
});
exports.app.post("/api/accounts", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ name: zod_1.z.string().min(1).max(100), type: zod_1.z.enum(["CASH", "SAVINGS", "CURRENT", "CREDIT_CARD", "DIGITAL_WALLET", "OTHER"]), currency: zod_1.z.enum(["NGN", "USD", "GBP", "EUR"]), openingBalance: zod_1.z.coerce.number().finite(), description: zod_1.z.string().max(500).optional() }).parse(req.body);
        if (!usingDatabase) {
            const account = { id: node_crypto_1.default.randomUUID(), userId: res.locals.user.id, ...data, currentBalance: data.openingBalance, archived: false, createdAt: new Date(), updatedAt: new Date() };
            const accounts = memoryAccounts.get(res.locals.user.id) ?? [];
            accounts.push(account);
            memoryAccounts.set(res.locals.user.id, accounts);
            return res.status(201).json(account);
        }
        const account = await exports.prisma.financialAccount.create({ data: { ...data, userId: res.locals.user.id, currentBalance: data.openingBalance } });
        res.status(201).json(account);
    }
    catch (error) {
        next(error);
    }
});
exports.app.patch("/api/accounts/:id", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ name: zod_1.z.string().min(1).max(100).optional(), description: zod_1.z.string().max(500).optional(), archived: zod_1.z.boolean().optional() }).parse(req.body);
        const account = await exports.prisma.financialAccount.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data });
        if (!account.count)
            return res.status(404).json({ error: "Account not found" });
        res.json(await exports.prisma.financialAccount.findUnique({ where: { id: req.params.id } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.get("/api/transactions", async (req, res) => {
    if (!usingDatabase) {
        let items = memoryTransactions.get(res.locals.user.id) ?? [];
        if (req.query.search)
            items = items.filter((item) => String(item.description).toLowerCase().includes(String(req.query.search).toLowerCase()));
        if (req.query.type)
            items = items.filter((item) => item.type === String(req.query.type).toUpperCase());
        const take = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
        const page = Math.max(1, Number(req.query.page ?? 1));
        const slice = items.slice((page - 1) * take, page * take);
        return res.json({ items: slice, total: items.length, page, pages: Math.ceil(items.length / take) });
    }
    const page = Math.max(1, Number(req.query.page ?? 1));
    const take = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
    const where = { userId: res.locals.user.id };
    if (req.query.type)
        where.type = String(req.query.type).toUpperCase();
    if (req.query.accountId)
        where.accountId = String(req.query.accountId);
    if (req.query.search)
        where.description = { contains: String(req.query.search), mode: "insensitive" };
    const [items, total] = await Promise.all([
        exports.prisma.transaction.findMany({ where, include: { account: true, destinationAccount: true, category: true }, orderBy: { date: "desc" }, skip: (page - 1) * take, take }),
        exports.prisma.transaction.count({ where })
    ]);
    res.json({ items, total, page, pages: Math.ceil(total / take) });
});
exports.app.post("/api/transactions", async (req, res, next) => {
    try {
        const data = zod_1.z.object({
            accountId: zod_1.z.string(), type: zod_1.z.enum(["INCOME", "EXPENSE", "TRANSFER"]), amount: money,
            description: zod_1.z.string().trim().min(1).max(200), categoryId: zod_1.z.string().optional(),
            destinationAccountId: zod_1.z.string().optional(), date: zod_1.z.coerce.date(),
            paymentMethod: zod_1.z.string().max(100).optional(), notes: zod_1.z.string().max(1000).optional(), idempotencyKey: zod_1.z.string().max(100).optional()
        }).parse(req.body);
        if (!usingDatabase) {
            if (data.type === "TRANSFER" && (!data.destinationAccountId || data.destinationAccountId === data.accountId))
                return res.status(400).json({ error: "Choose two different accounts for a transfer" });
            const accounts = memoryAccounts.get(res.locals.user.id) ?? [];
            const source = accounts.find((account) => account.id === data.accountId);
            if (!source)
                return res.status(404).json({ error: "Source account not found" });
            const transaction = { id: node_crypto_1.default.randomUUID(), userId: res.locals.user.id, ...data, amount: data.amount, account: source, destinationAccount: accounts.find((account) => account.id === data.destinationAccountId) ?? null, createdAt: new Date(), updatedAt: new Date() };
            const items = memoryTransactions.get(res.locals.user.id) ?? [];
            items.unshift(transaction);
            memoryTransactions.set(res.locals.user.id, items);
            source.currentBalance = Number(source.currentBalance) + (data.type === "INCOME" ? data.amount : -data.amount);
            if (data.type === "TRANSFER") {
                const destination = accounts.find((account) => account.id === data.destinationAccountId);
                if (destination)
                    destination.currentBalance = Number(destination.currentBalance) + data.amount;
            }
            memoryAccounts.set(res.locals.user.id, accounts);
            return res.status(201).json(transaction);
        }
        if (data.type === "TRANSFER" && (!data.destinationAccountId || data.destinationAccountId === data.accountId))
            return res.status(400).json({ error: "Choose two different accounts for a transfer" });
        const result = await exports.prisma.$transaction(async (tx) => {
            const existing = data.idempotencyKey ? await tx.transaction.findFirst({ where: { userId: res.locals.user.id, idempotencyKey: data.idempotencyKey } }) : null;
            if (existing)
                return existing;
            const source = await tx.financialAccount.findFirst({ where: { id: data.accountId, userId: res.locals.user.id, archived: false } });
            if (!source)
                throw Object.assign(new Error("Source account not found"), { status: 404 });
            const amount = data.amount;
            if (data.type === "INCOME") {
                await tx.financialAccount.update({ where: { id: source.id }, data: { currentBalance: { increment: amount } } });
            }
            else {
                await tx.financialAccount.update({ where: { id: source.id }, data: { currentBalance: { decrement: amount } } });
            }
            if (data.type === "TRANSFER") {
                const destination = await tx.financialAccount.findFirst({ where: { id: data.destinationAccountId, userId: res.locals.user.id, archived: false } });
                if (!destination)
                    throw Object.assign(new Error("Destination account not found"), { status: 404 });
                await tx.financialAccount.update({ where: { id: destination.id }, data: { currentBalance: { increment: amount } } });
            }
            return tx.transaction.create({ data: { ...data, userId: res.locals.user.id, amount } });
        });
        res.status(201).json(result);
    }
    catch (error) {
        next(error);
    }
});
exports.app.delete("/api/transactions/:id", async (req, res, next) => {
    try {
        await exports.prisma.$transaction(async (tx) => {
            const transaction = await tx.transaction.findFirst({ where: { id: req.params.id, userId: res.locals.user.id } });
            if (!transaction)
                throw Object.assign(new Error("Transaction not found"), { status: 404 });
            if (transaction.type === "INCOME")
                await tx.financialAccount.update({ where: { id: transaction.accountId }, data: { currentBalance: { decrement: transaction.amount } } });
            if (transaction.type === "EXPENSE")
                await tx.financialAccount.update({ where: { id: transaction.accountId }, data: { currentBalance: { increment: transaction.amount } } });
            if (transaction.type === "TRANSFER" && transaction.destinationAccountId) {
                await tx.financialAccount.update({ where: { id: transaction.accountId }, data: { currentBalance: { increment: transaction.amount } } });
                await tx.financialAccount.update({ where: { id: transaction.destinationAccountId }, data: { currentBalance: { decrement: transaction.amount } } });
            }
            await tx.transaction.delete({ where: { id: transaction.id } });
        });
        res.status(204).send();
    }
    catch (error) {
        next(error);
    }
});
exports.app.get("/api/categories", async (_req, res) => {
    if (!usingDatabase)
        return res.json([]);
    res.json(await exports.prisma.transactionCategory.findMany({ where: { userId: res.locals.user.id } }));
});
exports.app.post("/api/categories", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ name: zod_1.z.string().min(1).max(100), type: zod_1.z.enum(["INCOME", "EXPENSE", "TRANSFER"]).default("EXPENSE"), color: zod_1.z.string().optional() }).parse(req.body);
        res.status(201).json(await exports.prisma.transactionCategory.create({ data: { ...data, userId: res.locals.user.id } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.get("/api/budgets", async (_req, res) => {
    if (!usingDatabase)
        return res.json([]);
    res.json(await exports.prisma.budget.findMany({ where: { userId: res.locals.user.id }, include: { category: true } }));
});
exports.app.post("/api/budgets", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ name: zod_1.z.string().min(1), amount: money, categoryId: zod_1.z.string(), period: zod_1.z.enum(["monthly", "weekly", "yearly"]).default("monthly"), startDate: zod_1.z.coerce.date(), endDate: zod_1.z.coerce.date().optional() }).parse(req.body);
        res.status(201).json(await exports.prisma.budget.create({ data: { ...data, userId: res.locals.user.id } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.patch("/api/budgets/:id", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ name: zod_1.z.string().optional(), amount: zod_1.z.coerce.number().positive().optional(), status: zod_1.z.enum(["ACTIVE", "PAUSED", "ARCHIVED"]).optional() }).parse(req.body);
        const count = await exports.prisma.budget.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data });
        if (!count.count)
            return res.status(404).json({ error: "Budget not found" });
        res.json(await exports.prisma.budget.findUnique({ where: { id: req.params.id }, include: { category: true } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.delete("/api/budgets/:id", async (req, res) => {
    const result = await exports.prisma.budget.deleteMany({ where: { id: req.params.id, userId: res.locals.user.id } });
    if (!result.count)
        return res.status(404).json({ error: "Budget not found" });
    res.status(204).send();
});
exports.app.get("/api/savings-goals", async (_req, res) => {
    if (!usingDatabase)
        return res.json([]);
    res.json(await exports.prisma.savingsGoal.findMany({ where: { userId: res.locals.user.id }, include: { contributions: true } }));
});
exports.app.post("/api/savings-goals", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ name: zod_1.z.string().min(1), targetAmount: money, targetDate: zod_1.z.coerce.date().optional(), description: zod_1.z.string().optional() }).parse(req.body);
        res.status(201).json(await exports.prisma.savingsGoal.create({ data: { ...data, userId: res.locals.user.id } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.post("/api/savings-goals/:id/contributions", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ accountId: zod_1.z.string(), amount: money, type: zod_1.z.enum(["CONTRIBUTION", "WITHDRAWAL"]).default("CONTRIBUTION"), date: zod_1.z.coerce.date().optional(), note: zod_1.z.string().optional() }).parse(req.body);
        const result = await exports.prisma.$transaction(async (tx) => {
            const goal = await tx.savingsGoal.findFirst({ where: { id: req.params.id, userId: res.locals.user.id } });
            const account = await tx.financialAccount.findFirst({ where: { id: data.accountId, userId: res.locals.user.id } });
            if (!goal || !account)
                throw Object.assign(new Error("Goal or account not found"), { status: 404 });
            const signedAmount = data.type === "WITHDRAWAL" ? -data.amount : data.amount;
            await tx.financialAccount.update({
                where: { id: account.id },
                data: { currentBalance: data.type === "WITHDRAWAL" ? { increment: data.amount } : { decrement: data.amount } },
            });
            const updated = await tx.savingsGoal.update({ where: { id: goal.id }, data: { currentAmount: { increment: signedAmount }, status: goal.targetAmount.lte(goal.currentAmount.plus(signedAmount)) ? "COMPLETED" : "ACTIVE" } });
            await tx.savingsContribution.create({ data: { goalId: goal.id, accountId: account.id, amount: signedAmount, type: data.type, date: data.date, note: data.note } });
            return updated;
        });
        res.status(201).json(result);
    }
    catch (error) {
        next(error);
    }
});
exports.app.get("/api/recurring", async (_req, res) => {
    if (!usingDatabase)
        return res.json([]);
    res.json(await exports.prisma.recurringTransaction.findMany({ where: { userId: res.locals.user.id }, orderBy: { nextRun: "asc" } }));
});
exports.app.post("/api/recurring", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ accountId: zod_1.z.string(), categoryId: zod_1.z.string().optional(), type: zod_1.z.enum(["INCOME", "EXPENSE"]), description: zod_1.z.string().min(1), amount: money, frequency: zod_1.z.enum(["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]), nextRun: zod_1.z.coerce.date() }).parse(req.body);
        res.status(201).json(await exports.prisma.recurringTransaction.create({ data: { ...data, userId: res.locals.user.id } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.patch("/api/recurring/:id", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ status: zod_1.z.enum(["ACTIVE", "PAUSED", "CANCELLED"]).optional(), nextRun: zod_1.z.coerce.date().optional() }).parse(req.body);
        const count = await exports.prisma.recurringTransaction.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data });
        if (!count.count)
            return res.status(404).json({ error: "Recurring transaction not found" });
        res.json(await exports.prisma.recurringTransaction.findUnique({ where: { id: req.params.id } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.get("/api/debt", async (_req, res) => {
    if (!usingDatabase)
        return res.json([]);
    res.json(await exports.prisma.debt.findMany({ where: { userId: res.locals.user.id }, include: { repayments: true } }));
});
exports.app.post("/api/debt", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ name: zod_1.z.string().min(1), creditor: zod_1.z.string().min(1), originalAmount: money, outstandingBalance: zod_1.z.coerce.number().nonnegative().optional(), interestRate: zod_1.z.coerce.number().nonnegative().optional(), monthlyRepayment: zod_1.z.coerce.number().nonnegative(), dueDate: zod_1.z.coerce.date().optional(), notes: zod_1.z.string().optional() }).parse(req.body);
        res.status(201).json(await exports.prisma.debt.create({ data: { ...data, outstandingBalance: data.outstandingBalance ?? data.originalAmount, userId: res.locals.user.id } }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.post("/api/debt/:id/repayments", async (req, res, next) => {
    try {
        const data = zod_1.z.object({ amount: money, date: zod_1.z.coerce.date(), accountId: zod_1.z.string().optional(), note: zod_1.z.string().optional() }).parse(req.body);
        const result = await exports.prisma.$transaction(async (tx) => {
            const debt = await tx.debt.findFirst({ where: { id: req.params.id, userId: res.locals.user.id } });
            if (!debt)
                throw Object.assign(new Error("Debt not found"), { status: 404 });
            const remaining = debt.outstandingBalance.minus(data.amount);
            await tx.debt.update({ where: { id: debt.id }, data: { outstandingBalance: remaining, status: remaining.lte(0) ? "PAID" : "ACTIVE" } });
            if (data.accountId)
                await tx.financialAccount.update({ where: { id: data.accountId }, data: { currentBalance: { decrement: data.amount } } });
            return tx.debtRepayment.create({ data: { debtId: debt.id, ...data } });
        });
        res.status(201).json(result);
    }
    catch (error) {
        next(error);
    }
});
exports.app.get("/api/notifications", async (_req, res) => {
    if (!usingDatabase)
        return res.json([]);
    res.json(await exports.prisma.notification.findMany({ where: { userId: res.locals.user.id }, orderBy: { createdAt: "desc" } }));
});
exports.app.patch("/api/notifications/:id/read", async (req, res) => {
    const count = await exports.prisma.notification.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data: { read: true } });
    if (!count.count)
        return res.status(404).json({ error: "Notification not found" });
    res.json({ success: true });
});
exports.app.post("/api/notifications/read-all", async (_req, res) => {
    await exports.prisma.notification.updateMany({ where: { userId: res.locals.user.id, read: false }, data: { read: true } });
    res.json({ success: true });
});
exports.app.get("/api/reports/summary", async (_req, res) => {
    const userId = res.locals.user.id;
    if (!usingDatabase) {
        const items = memoryTransactions.get(userId) ?? [];
        const income = items.filter((item) => item.type === "INCOME").reduce((sum, item) => sum + Number(item.amount), 0);
        const expenses = items.filter((item) => item.type === "EXPENSE").reduce((sum, item) => sum + Number(item.amount), 0);
        const totalBalance = (memoryAccounts.get(userId) ?? []).reduce((sum, account) => sum + Number(account.currentBalance), 0);
        return res.json({ totalBalance, totalIncome: income, totalExpenses: expenses, netCashFlow: income - expenses });
    }
    const [accounts, income, expenses] = await Promise.all([
        exports.prisma.financialAccount.findMany({ where: { userId, archived: false } }),
        exports.prisma.transaction.aggregate({ where: { userId, type: "INCOME" }, _sum: { amount: true } }),
        exports.prisma.transaction.aggregate({ where: { userId, type: "EXPENSE" }, _sum: { amount: true } })
    ]);
    res.json({
        totalBalance: accounts.reduce((sum, account) => sum + Number(account.currentBalance), 0),
        totalIncome: Number(income._sum.amount ?? 0),
        totalExpenses: Number(expenses._sum.amount ?? 0),
        netCashFlow: Number(income._sum.amount ?? 0) - Number(expenses._sum.amount ?? 0)
    });
});
exports.app.get("/api/settings", async (_req, res) => {
    if (!usingDatabase) {
        const user = res.locals.user;
        return res.json({
            id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency,
            timezone: user.timezone, dateFormat: user.dateFormat, theme: user.theme, avatarDataUrl: user.avatarDataUrl,
        });
    }
    const user = await exports.prisma.user.findUnique({ where: { id: res.locals.user.id } });
    if (!user)
        return res.status(404).json({ error: "User not found" });
    const { passwordHash, ...settings } = user;
    res.json(settings);
});
exports.app.patch("/api/settings", async (req, res, next) => {
    try {
        const avatarDataUrlSchema = zod_1.z.string()
            .regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/)
            .max(350_000)
            .refine((value) => {
            const base64 = value.slice(value.indexOf(",") + 1);
            const decoded = Buffer.from(base64, "base64");
            return decoded.byteLength <= 256 * 1024 && decoded.toString("base64") === base64;
        }, {
            message: "Profile photo must be 256 KB or smaller after compression",
        });
        const data = zod_1.z.object({
            name: zod_1.z.string().min(2).optional(),
            preferredCurrency: zod_1.z.enum(["NGN", "USD", "GBP", "EUR"]).optional(),
            timezone: zod_1.z.string().optional(),
            dateFormat: zod_1.z.string().optional(),
            theme: zod_1.z.enum(["light", "dark"]).optional(),
            notificationPreferences: zod_1.z.record(zod_1.z.string(), zod_1.z.boolean()).optional(),
            avatarDataUrl: zod_1.z.union([avatarDataUrlSchema, zod_1.z.null()]).optional(),
        }).parse(req.body);
        if (!usingDatabase) {
            const stored = memoryUsers.get(res.locals.user.id);
            if (!stored)
                return res.status(404).json({ error: "User not found" });
            if (data.name)
                stored.name = data.name;
            if (data.preferredCurrency)
                stored.preferredCurrency = data.preferredCurrency;
            if (data.theme)
                stored.theme = data.theme;
            if (data.timezone)
                stored.timezone = data.timezone;
            if (data.dateFormat)
                stored.dateFormat = data.dateFormat;
            if (data.avatarDataUrl !== undefined)
                stored.avatarDataUrl = data.avatarDataUrl;
            memoryUsers.set(stored.id, stored);
            return res.json({
                id: stored.id,
                name: stored.name,
                email: stored.email,
                preferredCurrency: stored.preferredCurrency,
                theme: stored.theme,
                timezone: stored.timezone,
                dateFormat: stored.dateFormat,
                avatarDataUrl: stored.avatarDataUrl,
            });
        }
        res.json(await exports.prisma.user.update({
            where: { id: res.locals.user.id },
            data,
            select: {
                id: true,
                name: true,
                email: true,
                preferredCurrency: true,
                timezone: true,
                dateFormat: true,
                theme: true,
                notificationPreferences: true,
                avatarDataUrl: true,
            },
        }));
    }
    catch (error) {
        next(error);
    }
});
exports.app.use((error, _req, res, _next) => {
    if (error instanceof zod_1.z.ZodError)
        return res.status(400).json({ error: "Invalid input", fields: error.flatten() });
    if (error && typeof error === "object" && "status" in error) {
        const handled = error;
        return res.status(handled.status).json({ error: handled.message });
    }
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
});
