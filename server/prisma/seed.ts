import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const demoEmail = "demo@finora.local";
  const demo = await prisma.user.upsert({
    where: { email: demoEmail },
    update: {},
    create: {
      name: "FINCREST Demo",
      email: demoEmail,
      passwordHash: await bcrypt.hash("Demo1234", 12),
      emailVerifiedAt: new Date(),
      preferredCurrency: "NGN",
    },
  });
  console.log(`Seed-ready demo account: ${demo.email}`);
  console.log("This demo account is for local development only.");
}

main().finally(() => prisma.$disconnect());
