import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();
export const app = express();
const usingDatabase = Boolean(process.env.DATABASE_URL);
const memoryUsers = new Map<string, {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  preferredCurrency: string;
  avatarDataUrl: string | null;
  theme: "light" | "dark";
  timezone: string;
  dateFormat: string;
}>();
const memorySessions = new Map<string, { userId: string; expiresAt: Date }>();
const memoryResetTokens = new Map<string, { userId: string; expiresAt: Date }>();
const memoryAccounts = new Map<string, Array<Record<string, unknown>>>();
const memoryTransactions = new Map<string, Array<Record<string, unknown>>>();
app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL ?? "http://localhost:5173", credentials: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const cookieName = "finora_session";
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

async function requireUser(req: express.Request, res: express.Response, next: express.NextFunction) {
  const token = req.cookies[cookieName] as string | undefined;
  if (!token) return res.status(401).json({ error: "Authentication required" });
  if (!usingDatabase) {
    const session = memorySessions.get(hashToken(token));
    if (!session || session.expiresAt < new Date()) return res.status(401).json({ error: "Session expired" });
    const user = memoryUsers.get(session.userId);
    if (!user) return res.status(401).json({ error: "Session expired" });
    res.locals.user = user;
    return next();
  }
  const session = await prisma.session.findUnique({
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
    if (session) await prisma.session.delete({ where: { id: session.id } });
    return res.status(401).json({ error: "Session expired" });
  }
  res.locals.user = session.user;
  next();
}

const money = z.coerce.number().finite().positive();
const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/),
  preferredCurrency: z.enum(["NGN", "USD", "GBP", "EUR"]).default("NGN")
});
const resetPasswordSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  password: z.string().min(8).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/),
});

async function sendPasswordResetEmail(email: string, resetUrl: string) {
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
  if (!response.ok) throw Object.assign(new Error("Password reset email delivery failed"), { status: 502 });
}

app.get("/api/health", async (_req, res, next) => {
  try {
    if (process.env.NODE_ENV === "production" && usingDatabase) {
      await prisma.$queryRaw`SELECT 1`;
    }
    res.json({ status: "ok", service: "fincrest-api" });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/forgot-password", authLimiter, async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().trim().email().toLowerCase() }).parse(req.body);
    if (process.env.NODE_ENV === "production" && (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM)) {
      return res.status(503).json({ error: "Password reset email is not configured" });
    }

    const user = usingDatabase
      ? await prisma.user.findUnique({ where: { email } })
      : [...memoryUsers.values()].find((entry) => entry.email === email);
    let developmentResetToken: string | undefined;

    if (user) {
      const token = crypto.randomBytes(32).toString("hex");
      const tokenHash = hashToken(token);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      if (usingDatabase) {
        await prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
        await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt } });
      } else {
        for (const [hash, entry] of memoryResetTokens) {
          if (entry.userId === user.id) memoryResetTokens.delete(hash);
        }
        memoryResetTokens.set(tokenHash, { userId: user.id, expiresAt });
      }

      const resetUrl = new URL(`/reset-password?token=${token}`, process.env.CLIENT_URL ?? "http://localhost:5173").toString();
      if (process.env.NODE_ENV === "production") await sendPasswordResetEmail(user.email, resetUrl);
      else developmentResetToken = token;
    }

    const response: { message: string; developmentResetToken?: string } = {
      message: "If an account exists for that email, password reset instructions have been sent.",
    };
    if (developmentResetToken) response.developmentResetToken = developmentResetToken;
    res.json(response);
  } catch (error) { next(error); }
});

app.post("/api/auth/reset-password", authLimiter, async (req, res, next) => {
  try {
    const data = resetPasswordSchema.parse(req.body);
    const tokenHash = hashToken(data.token);
    const now = new Date();
    const passwordHash = await bcrypt.hash(data.password, 12);

    if (!usingDatabase) {
      const reset = memoryResetTokens.get(tokenHash);
      if (!reset || reset.expiresAt <= now) return res.status(400).json({ error: "Reset link is invalid or expired" });
      const user = memoryUsers.get(reset.userId);
      if (!user) return res.status(400).json({ error: "Reset link is invalid or expired" });
      user.passwordHash = passwordHash;
      memoryUsers.set(user.id, user);
      memoryResetTokens.delete(tokenHash);
      for (const [hash, session] of memorySessions) {
        if (session.userId === user.id) memorySessions.delete(hash);
      }
      return res.json({ success: true });
    }

    const reset = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
    if (!reset || reset.usedAt || reset.expiresAt <= now) return res.status(400).json({ error: "Reset link is invalid or expired" });
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: reset.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (!claimed.count) throw Object.assign(new Error("Reset link is invalid or expired"), { status: 400 });
      await tx.user.update({ where: { id: reset.userId }, data: { passwordHash } });
      await tx.session.deleteMany({ where: { userId: reset.userId } });
    });
    res.json({ success: true });
  } catch (error) { next(error); }
});

app.post("/api/auth/register", authLimiter, async (req, res, next) => {
  try {
    const data = registerSchema.parse(req.body);
    if (!usingDatabase) {
      if ([...memoryUsers.values()].some((user) => user.email === data.email)) return res.status(409).json({ error: "Email is already registered" });
      const passwordHash = await bcrypt.hash(data.password, 12);
      const id = crypto.randomUUID();
      const user = {
        id,
        name: data.name,
        email: data.email,
        passwordHash,
        preferredCurrency: data.preferredCurrency,
        avatarDataUrl: null,
        theme: "dark" as const,
        timezone: "Africa/Lagos",
        dateFormat: "DD/MM/YYYY",
      };
      memoryUsers.set(id, user);
      const token = crypto.randomBytes(32).toString("hex");
      memorySessions.set(hashToken(token), { userId: id, expiresAt: new Date(Date.now() + 30 * 86400000) });
      res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
      return res.status(201).json({ user: { id, name: data.name, email: data.email, preferredCurrency: data.preferredCurrency } });
    }
    if (await prisma.user.findUnique({ where: { email: data.email } })) return res.status(409).json({ error: "Email is already registered" });
    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await prisma.user.create({ data: { name: data.name, email: data.email, passwordHash, preferredCurrency: data.preferredCurrency } });
    const token = crypto.randomBytes(32).toString("hex");
    await prisma.session.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400000) } });
    res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
    res.status(201).json({ user: { id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency } });
  } catch (error) { next(error); }
});

app.post("/api/auth/login", authLimiter, async (req, res, next) => {
  try {
    const data = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    if (!usingDatabase) {
      const user = [...memoryUsers.values()].find((entry) => entry.email === data.email.toLowerCase());
      if (!user || !(await bcrypt.compare(data.password, user.passwordHash))) return res.status(401).json({ error: "Invalid email or password" });
      const token = crypto.randomBytes(32).toString("hex");
      memorySessions.set(hashToken(token), { userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400000) });
      res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
      return res.json({ user: { id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency } });
    }
    const user = await prisma.user.findUnique({ where: { email: data.email.toLowerCase() } });
    if (!user || !(await bcrypt.compare(data.password, user.passwordHash))) return res.status(401).json({ error: "Invalid email or password" });
    const token = crypto.randomBytes(32).toString("hex");
    await prisma.session.create({ data: { tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + 30 * 86400000) } });
    res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 30 * 86400000 });
    res.json({ user: { id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency } });
  } catch (error) { next(error); }
});

app.post("/api/auth/logout", async (req, res, next) => {
  const token = req.cookies[cookieName] as string | undefined;
  if (!usingDatabase) {
    if (token) memorySessions.delete(hashToken(token));
    res.clearCookie(cookieName);
    return res.json({ success: true });
  }
  try {
    if (token) await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
    res.clearCookie(cookieName);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});
app.get("/api/auth/me", requireUser, async (_req, res) => {
  const user = res.locals.user;
  if (!usingDatabase) {
    return res.json({
      id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency,
      timezone: user.timezone, dateFormat: user.dateFormat, theme: user.theme, avatarDataUrl: user.avatarDataUrl,
    });
  }
  const profile = await prisma.user.findUnique({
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
  if (!profile) return res.status(404).json({ error: "User not found" });
  res.json(profile);
});

app.use(requireUser);

app.get("/api/accounts", async (_req, res) => {
  if (!usingDatabase) return res.json(memoryAccounts.get(res.locals.user.id) ?? []);
  res.json(await prisma.financialAccount.findMany({ where: { userId: res.locals.user.id, archived: false }, orderBy: { createdAt: "desc" } }));
});
app.post("/api/accounts", async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().min(1).max(100), type: z.enum(["CASH","SAVINGS","CURRENT","CREDIT_CARD","DIGITAL_WALLET","OTHER"]), currency: z.enum(["NGN","USD","GBP","EUR"]), openingBalance: z.coerce.number().finite(), description: z.string().max(500).optional() }).parse(req.body);
    if (!usingDatabase) {
      const account = { id: crypto.randomUUID(), userId: res.locals.user.id, ...data, currentBalance: data.openingBalance, archived: false, createdAt: new Date(), updatedAt: new Date() };
      const accounts = memoryAccounts.get(res.locals.user.id) ?? [];
      accounts.push(account);
      memoryAccounts.set(res.locals.user.id, accounts);
      return res.status(201).json(account);
    }
    const account = await prisma.financialAccount.create({ data: { ...data, userId: res.locals.user.id, currentBalance: data.openingBalance } });
    res.status(201).json(account);
  } catch (error) { next(error); }
});
app.patch("/api/accounts/:id", async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().min(1).max(100).optional(), description: z.string().max(500).optional(), archived: z.boolean().optional() }).parse(req.body);
    const account = await prisma.financialAccount.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data });
    if (!account.count) return res.status(404).json({ error: "Account not found" });
    res.json(await prisma.financialAccount.findUnique({ where: { id: req.params.id } }));
  } catch (error) { next(error); }
});

app.get("/api/transactions", async (req, res) => {
  if (!usingDatabase) {
    let items = memoryTransactions.get(res.locals.user.id) ?? [];
    if (req.query.search) items = items.filter((item) => String(item.description).toLowerCase().includes(String(req.query.search).toLowerCase()));
    if (req.query.type) items = items.filter((item) => item.type === String(req.query.type).toUpperCase());
    const take = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
    const page = Math.max(1, Number(req.query.page ?? 1));
    const slice = items.slice((page - 1) * take, page * take);
    return res.json({ items: slice, total: items.length, page, pages: Math.ceil(items.length / take) });
  }
  const page = Math.max(1, Number(req.query.page ?? 1));
  const take = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
  const where: Record<string, unknown> = { userId: res.locals.user.id };
  if (req.query.type) where.type = String(req.query.type).toUpperCase();
  if (req.query.accountId) where.accountId = String(req.query.accountId);
  if (req.query.search) where.description = { contains: String(req.query.search), mode: "insensitive" };
  const [items, total] = await Promise.all([
    prisma.transaction.findMany({ where, include: { account: true, destinationAccount: true, category: true }, orderBy: { date: "desc" }, skip: (page - 1) * take, take }),
    prisma.transaction.count({ where })
  ]);
  res.json({ items, total, page, pages: Math.ceil(total / take) });
});
app.post("/api/transactions", async (req, res, next) => {
  try {
    const data = z.object({
      accountId: z.string(), type: z.enum(["INCOME","EXPENSE","TRANSFER"]), amount: money,
      description: z.string().trim().min(1).max(200), categoryId: z.string().optional(),
      destinationAccountId: z.string().optional(), date: z.coerce.date(),
      paymentMethod: z.string().max(100).optional(), notes: z.string().max(1000).optional(), idempotencyKey: z.string().max(100).optional()
    }).parse(req.body);
    if (!usingDatabase) {
      if (data.type === "TRANSFER" && (!data.destinationAccountId || data.destinationAccountId === data.accountId)) return res.status(400).json({ error: "Choose two different accounts for a transfer" });
      const accounts = memoryAccounts.get(res.locals.user.id) ?? [];
      const source = accounts.find((account) => account.id === data.accountId);
      if (!source) return res.status(404).json({ error: "Source account not found" });
      const transaction = { id: crypto.randomUUID(), userId: res.locals.user.id, ...data, amount: data.amount, account: source, destinationAccount: accounts.find((account) => account.id === data.destinationAccountId) ?? null, createdAt: new Date(), updatedAt: new Date() };
      const items = memoryTransactions.get(res.locals.user.id) ?? [];
      items.unshift(transaction);
      memoryTransactions.set(res.locals.user.id, items);
      source.currentBalance = Number(source.currentBalance) + (data.type === "INCOME" ? data.amount : -data.amount);
      if (data.type === "TRANSFER") {
        const destination = accounts.find((account) => account.id === data.destinationAccountId);
        if (destination) destination.currentBalance = Number(destination.currentBalance) + data.amount;
      }
      memoryAccounts.set(res.locals.user.id, accounts);
      return res.status(201).json(transaction);
    }
    if (data.type === "TRANSFER" && (!data.destinationAccountId || data.destinationAccountId === data.accountId)) return res.status(400).json({ error: "Choose two different accounts for a transfer" });
    const result = await prisma.$transaction(async (tx) => {
      const existing = data.idempotencyKey ? await tx.transaction.findFirst({ where: { userId: res.locals.user.id, idempotencyKey: data.idempotencyKey } }) : null;
      if (existing) return existing;
      const source = await tx.financialAccount.findFirst({ where: { id: data.accountId, userId: res.locals.user.id, archived: false } });
      if (!source) throw Object.assign(new Error("Source account not found"), { status: 404 });
      const amount = data.amount;
      if (data.type === "INCOME") {
        await tx.financialAccount.update({ where: { id: source.id }, data: { currentBalance: { increment: amount } } });
      } else {
        await tx.financialAccount.update({ where: { id: source.id }, data: { currentBalance: { decrement: amount } } });
      }
      if (data.type === "TRANSFER") {
        const destination = await tx.financialAccount.findFirst({ where: { id: data.destinationAccountId, userId: res.locals.user.id, archived: false } });
        if (!destination) throw Object.assign(new Error("Destination account not found"), { status: 404 });
        await tx.financialAccount.update({ where: { id: destination.id }, data: { currentBalance: { increment: amount } } });
      }
      return tx.transaction.create({ data: { ...data, userId: res.locals.user.id, amount } });
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});
app.delete("/api/transactions/:id", async (req, res, next) => {
  try {
    await prisma.$transaction(async (tx) => {
      const transaction = await tx.transaction.findFirst({ where: { id: req.params.id, userId: res.locals.user.id } });
      if (!transaction) throw Object.assign(new Error("Transaction not found"), { status: 404 });
      if (transaction.type === "INCOME") await tx.financialAccount.update({ where: { id: transaction.accountId }, data: { currentBalance: { decrement: transaction.amount } } });
      if (transaction.type === "EXPENSE") await tx.financialAccount.update({ where: { id: transaction.accountId }, data: { currentBalance: { increment: transaction.amount } } });
      if (transaction.type === "TRANSFER" && transaction.destinationAccountId) {
        await tx.financialAccount.update({ where: { id: transaction.accountId }, data: { currentBalance: { increment: transaction.amount } } });
        await tx.financialAccount.update({ where: { id: transaction.destinationAccountId }, data: { currentBalance: { decrement: transaction.amount } } });
      }
      await tx.transaction.delete({ where: { id: transaction.id } });
    });
    res.status(204).send();
  } catch (error) { next(error); }
});

app.get("/api/categories", async (_req, res) => {
  if (!usingDatabase) return res.json([]);
  res.json(await prisma.transactionCategory.findMany({ where: { userId: res.locals.user.id } }));
});
app.post("/api/categories", async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().min(1).max(100), type: z.enum(["INCOME","EXPENSE","TRANSFER"]).default("EXPENSE"), color: z.string().optional() }).parse(req.body);
    res.status(201).json(await prisma.transactionCategory.create({ data: { ...data, userId: res.locals.user.id } }));
  } catch (error) { next(error); }
});

app.get("/api/budgets", async (_req, res) => {
  if (!usingDatabase) return res.json([]);
  res.json(await prisma.budget.findMany({ where: { userId: res.locals.user.id }, include: { category: true } }));
});
app.post("/api/budgets", async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().min(1), amount: money, categoryId: z.string(), period: z.enum(["monthly","weekly","yearly"]).default("monthly"), startDate: z.coerce.date(), endDate: z.coerce.date().optional() }).parse(req.body);
    res.status(201).json(await prisma.budget.create({ data: { ...data, userId: res.locals.user.id } }));
  } catch (error) { next(error); }
});
app.patch("/api/budgets/:id", async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().optional(), amount: z.coerce.number().positive().optional(), status: z.enum(["ACTIVE","PAUSED","ARCHIVED"]).optional() }).parse(req.body);
    const count = await prisma.budget.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data });
    if (!count.count) return res.status(404).json({ error: "Budget not found" });
    res.json(await prisma.budget.findUnique({ where: { id: req.params.id }, include: { category: true } }));
  } catch (error) { next(error); }
});
app.delete("/api/budgets/:id", async (req, res) => {
  const result = await prisma.budget.deleteMany({ where: { id: req.params.id, userId: res.locals.user.id } });
  if (!result.count) return res.status(404).json({ error: "Budget not found" });
  res.status(204).send();
});

app.get("/api/savings-goals", async (_req, res) => {
  if (!usingDatabase) return res.json([]);
  res.json(await prisma.savingsGoal.findMany({ where: { userId: res.locals.user.id }, include: { contributions: true } }));
});
app.post("/api/savings-goals", async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().min(1), targetAmount: money, targetDate: z.coerce.date().optional(), description: z.string().optional() }).parse(req.body);
    res.status(201).json(await prisma.savingsGoal.create({ data: { ...data, userId: res.locals.user.id } }));
  } catch (error) { next(error); }
});
app.post("/api/savings-goals/:id/contributions", async (req, res, next) => {
  try {
    const data = z.object({ accountId: z.string(), amount: money, type: z.enum(["CONTRIBUTION","WITHDRAWAL"]).default("CONTRIBUTION"), date: z.coerce.date().optional(), note: z.string().optional() }).parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const goal = await tx.savingsGoal.findFirst({ where: { id: req.params.id, userId: res.locals.user.id } });
      const account = await tx.financialAccount.findFirst({ where: { id: data.accountId, userId: res.locals.user.id } });
      if (!goal || !account) throw Object.assign(new Error("Goal or account not found"), { status: 404 });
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
  } catch (error) { next(error); }
});

app.get("/api/recurring", async (_req, res) => {
  if (!usingDatabase) return res.json([]);
  res.json(await prisma.recurringTransaction.findMany({ where: { userId: res.locals.user.id }, orderBy: { nextRun: "asc" } }));
});
app.post("/api/recurring", async (req, res, next) => {
  try {
    const data = z.object({ accountId: z.string(), categoryId: z.string().optional(), type: z.enum(["INCOME","EXPENSE"]), description: z.string().min(1), amount: money, frequency: z.enum(["DAILY","WEEKLY","MONTHLY","QUARTERLY","YEARLY"]), nextRun: z.coerce.date() }).parse(req.body);
    res.status(201).json(await prisma.recurringTransaction.create({ data: { ...data, userId: res.locals.user.id } }));
  } catch (error) { next(error); }
});
app.patch("/api/recurring/:id", async (req, res, next) => {
  try {
    const data = z.object({ status: z.enum(["ACTIVE","PAUSED","CANCELLED"]).optional(), nextRun: z.coerce.date().optional() }).parse(req.body);
    const count = await prisma.recurringTransaction.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data });
    if (!count.count) return res.status(404).json({ error: "Recurring transaction not found" });
    res.json(await prisma.recurringTransaction.findUnique({ where: { id: req.params.id } }));
  } catch (error) { next(error); }
});

app.get("/api/debt", async (_req, res) => {
  if (!usingDatabase) return res.json([]);
  res.json(await prisma.debt.findMany({ where: { userId: res.locals.user.id }, include: { repayments: true } }));
});
app.post("/api/debt", async (req, res, next) => {
  try {
    const data = z.object({ name: z.string().min(1), creditor: z.string().min(1), originalAmount: money, outstandingBalance: z.coerce.number().nonnegative().optional(), interestRate: z.coerce.number().nonnegative().optional(), monthlyRepayment: z.coerce.number().nonnegative(), dueDate: z.coerce.date().optional(), notes: z.string().optional() }).parse(req.body);
    res.status(201).json(await prisma.debt.create({ data: { ...data, outstandingBalance: data.outstandingBalance ?? data.originalAmount, userId: res.locals.user.id } }));
  } catch (error) { next(error); }
});
app.post("/api/debt/:id/repayments", async (req, res, next) => {
  try {
    const data = z.object({ amount: money, date: z.coerce.date(), accountId: z.string().optional(), note: z.string().optional() }).parse(req.body);
    const result = await prisma.$transaction(async (tx) => {
      const debt = await tx.debt.findFirst({ where: { id: req.params.id, userId: res.locals.user.id } });
      if (!debt) throw Object.assign(new Error("Debt not found"), { status: 404 });
      const remaining = debt.outstandingBalance.minus(data.amount);
      await tx.debt.update({ where: { id: debt.id }, data: { outstandingBalance: remaining, status: remaining.lte(0) ? "PAID" : "ACTIVE" } });
      if (data.accountId) await tx.financialAccount.update({ where: { id: data.accountId }, data: { currentBalance: { decrement: data.amount } } });
      return tx.debtRepayment.create({ data: { debtId: debt.id, ...data } });
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

app.get("/api/notifications", async (_req, res) => {
  if (!usingDatabase) return res.json([]);
  res.json(await prisma.notification.findMany({ where: { userId: res.locals.user.id }, orderBy: { createdAt: "desc" } }));
});
app.patch("/api/notifications/:id/read", async (req, res) => {
  const count = await prisma.notification.updateMany({ where: { id: req.params.id, userId: res.locals.user.id }, data: { read: true } });
  if (!count.count) return res.status(404).json({ error: "Notification not found" });
  res.json({ success: true });
});
app.post("/api/notifications/read-all", async (_req, res) => {
  await prisma.notification.updateMany({ where: { userId: res.locals.user.id, read: false }, data: { read: true } });
  res.json({ success: true });
});

app.get("/api/reports/summary", async (_req, res) => {
  const userId = res.locals.user.id;
  if (!usingDatabase) {
    const items = memoryTransactions.get(userId) ?? [];
    const income = items.filter((item) => item.type === "INCOME").reduce((sum, item) => sum + Number(item.amount), 0);
    const expenses = items.filter((item) => item.type === "EXPENSE").reduce((sum, item) => sum + Number(item.amount), 0);
    const totalBalance = (memoryAccounts.get(userId) ?? []).reduce((sum, account) => sum + Number(account.currentBalance), 0);
    return res.json({ totalBalance, totalIncome: income, totalExpenses: expenses, netCashFlow: income - expenses });
  }
  const [accounts, income, expenses] = await Promise.all([
    prisma.financialAccount.findMany({ where: { userId, archived: false } }),
    prisma.transaction.aggregate({ where: { userId, type: "INCOME" }, _sum: { amount: true } }),
    prisma.transaction.aggregate({ where: { userId, type: "EXPENSE" }, _sum: { amount: true } })
  ]);
  res.json({
    totalBalance: accounts.reduce((sum, account) => sum + Number(account.currentBalance), 0),
    totalIncome: Number(income._sum.amount ?? 0),
    totalExpenses: Number(expenses._sum.amount ?? 0),
    netCashFlow: Number(income._sum.amount ?? 0) - Number(expenses._sum.amount ?? 0)
  });
});

app.get("/api/settings", async (_req, res) => {
  if (!usingDatabase) {
    const user = res.locals.user;
    return res.json({
      id: user.id, name: user.name, email: user.email, preferredCurrency: user.preferredCurrency,
      timezone: user.timezone, dateFormat: user.dateFormat, theme: user.theme, avatarDataUrl: user.avatarDataUrl,
    });
  }
  const user = await prisma.user.findUnique({ where: { id: res.locals.user.id } });
  if (!user) return res.status(404).json({ error: "User not found" });
  const { passwordHash, ...settings } = user;
  res.json(settings);
});
app.patch("/api/settings", async (req, res, next) => {
  try {
    const avatarDataUrlSchema = z.string()
      .regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/)
      .max(350_000)
      .refine((value) => {
        const base64 = value.slice(value.indexOf(",") + 1);
        const decoded = Buffer.from(base64, "base64");
        return decoded.byteLength <= 256 * 1024 && decoded.toString("base64") === base64;
      }, {
        message: "Profile photo must be 256 KB or smaller after compression",
      });
    const data = z.object({
      name: z.string().min(2).optional(),
      preferredCurrency: z.enum(["NGN","USD","GBP","EUR"]).optional(),
      timezone: z.string().optional(),
      dateFormat: z.string().optional(),
      theme: z.enum(["light","dark"]).optional(),
      notificationPreferences: z.record(z.string(), z.boolean()).optional(),
      avatarDataUrl: z.union([avatarDataUrlSchema, z.null()]).optional(),
    }).parse(req.body);
    if (!usingDatabase) {
      const stored = memoryUsers.get(res.locals.user.id);
      if (!stored) return res.status(404).json({ error: "User not found" });
      if (data.name) stored.name = data.name;
      if (data.preferredCurrency) stored.preferredCurrency = data.preferredCurrency;
      if (data.theme) stored.theme = data.theme;
      if (data.timezone) stored.timezone = data.timezone;
      if (data.dateFormat) stored.dateFormat = data.dateFormat;
      if (data.avatarDataUrl !== undefined) stored.avatarDataUrl = data.avatarDataUrl;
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
    res.json(await prisma.user.update({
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
  } catch (error) { next(error); }
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof z.ZodError) return res.status(400).json({ error: "Invalid input", fields: error.flatten() });
  if (error && typeof error === "object" && "status" in error) {
    const handled = error as unknown as { status: number; message: string };
    return res.status(handled.status).json({ error: handled.message });
  }
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
});
