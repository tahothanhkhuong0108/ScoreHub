import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Request, Response, NextFunction } from "express";
import { SessionModel, UserModel, cleanDoc, type UserDoc } from "./db";
import { storage } from "./files";

declare global {
  namespace Express {
    interface Request {
      user: UserDoc;
      /** Owner key for shared data (classes, assets, jobs). */
      ownerKey: string;
    }
  }
}

export const ownerKeyOf = (user: UserDoc) => user.workspaceId || user.id;

export function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, 64);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export const publicUser = (user: UserDoc) => ({
  id: user.id,
  email: user.email,
  username: user.username,
  name: user.name || user.username,
  role: user.role ?? "user",
  threshold: user.threshold,
  hasGeminiKey: Boolean(user.geminiKey),
  smtpEmail: user.smtpEmail || "",
  smtpSenderName: user.smtpSenderName || "",
  smtpAutoSend: Boolean(user.smtpAutoSend),
  hasSmtpConfig: Boolean(user.smtpEmail && user.smtpAppPassword),
});

export async function createSession(userId: string, res: Response) {
  const token = randomBytes(32).toString("hex");
  await SessionModel.create({
    _id: digest(token),
    userId,
    expiresAt: new Date(Date.now() + 7 * 86400000),
  });
  res.cookie("scorehub_session", token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 7 * 86400000,
    path: "/",
  });
}

export function sessionId(req: Request) {
  const token = /(?:^|;\s*)scorehub_session=([^;]+)/.exec(
    req.headers.cookie || "",
  )?.[1];
  return token ? digest(token) : "";
}

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const sid = sessionId(req);
    if (!sid) {
      res.status(401).json({ error: "Vui lòng đăng nhập để tiếp tục." });
      return;
    }
    const session = cleanDoc(await SessionModel.findById(sid).lean());
    if (!session || new Date(session.expiresAt) < new Date()) {
      res.status(401).json({ error: "Vui lòng đăng nhập để tiếp tục." });
      return;
    }
    const user = cleanDoc(
      await UserModel.findById(session.userId).lean(),
    ) as UserDoc | null;
    if (!user || user.disabled) {
      res.status(401).json({ error: "Vui lòng đăng nhập để tiếp tục." });
      return;
    }
    req.user = user;
    req.ownerKey = ownerKeyOf(user);
    if (req.ownerKey !== user.id) {
      const owner = await UserModel.findById(req.ownerKey)
        .select("threshold smtpEmail smtpAppPassword smtpSenderName smtpAutoSend")
        .lean();
      if (owner) {
        user.threshold = owner.threshold;
        if (!user.smtpEmail && !user.smtpAppPassword && owner.smtpEmail && owner.smtpAppPassword) {
          user.smtpEmail = owner.smtpEmail;
          user.smtpAppPassword = owner.smtpAppPassword;
          user.smtpSenderName = owner.smtpSenderName;
          user.smtpAutoSend = owner.smtpAutoSend;
        }
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}

function encryptionKey() {
  const file = path.join(storage, ".master-key");
  if (!existsSync(file))
    writeFileSync(file, randomBytes(32), { mode: 0o600, flag: "wx" });
  return readFileSync(file);
}

export function encryptSecret(value: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), encrypted]
    .map((b) => b.toString("base64"))
    .join(".");
}

export function decryptSecret(value: string) {
  const [iv, tag, data] = value.split(".").map((v) => Buffer.from(v, "base64"));
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8");
}
