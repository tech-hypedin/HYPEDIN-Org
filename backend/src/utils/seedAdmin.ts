import "dotenv/config";
import { parseArgs } from "node:util";
import { connectDatabase, disconnectDatabase } from "../config/database.js";
import UserModel from "../models/userModel.js";

// Values from the command line win; otherwise .env is used
const { values } = parseArgs({
  options: {
    name: { type: "string" },
    email: { type: "string" },
    phone: { type: "string" },
    password: { type: "string" },
  },
});

const name = values.name ?? process.env.ADMIN_NAME ?? "Super Admin";
const email = (values.email ?? process.env.ADMIN_EMAIL)?.trim().toLowerCase();
const phoneNumber = (values.phone ?? process.env.ADMIN_PHONE)?.replace(/[\s-]/g, "");
const password = values.password ?? process.env.ADMIN_PASSWORD;

async function seedAdmin(): Promise<void> {
  if (!email || !phoneNumber || !password) {
    console.error("seedAdmin: email, phone and password are required (as flags or ADMIN_* in .env).");
    process.exitCode = 1;
    return;
  }
  if (password.length < 6) {
    console.error("seedAdmin: password must be at least 6 characters.");
    process.exitCode = 1;
    return;
  }

  try {
    await connectDatabase();

    const existing = await UserModel.findOne({ $or: [{ email }, { phoneNumber }] });
    if (existing) {
      console.log(`seedAdmin: a user with ${email} or ${phoneNumber} already exists. Nothing changed.`);
      return;
    }

    // Plain password: the model's pre-save hook hashes it
    await UserModel.create({ name, email, phoneNumber, password, role: "Admin" });
    console.log(`seedAdmin: admin created (${email})`);
  } catch (error) {
    console.error("seedAdmin failed:", error);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

void seedAdmin();