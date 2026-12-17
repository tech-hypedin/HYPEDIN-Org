import crypto from "node:crypto";
import { Types } from "mongoose";
import RegistrationFormModel, { type IRegistrationForm } from "../models/registrationFormModel.js";
import RegistrationModel, {
  STUDY_YEARS,
  type IAnswer,
  type RegistrationSource,
  type StudyYear,
} from "../models/registrationModel.js";
import EventModel, { type EventStatus, type IEvent } from "../models/eventModel.js";
import { isValidEmail, isValidPhone, nonEmptyString, normalizePhone } from "./requestHelpers.js";

// Sign-ups are accepted before and during the event, and while proofs are being collected
export const REGISTRATION_EVENT_STATUSES: EventStatus[] = ["Scheduled", "Live", "ProofDue"];

// Hashes an IP address so we can spot spam without storing the address itself
export const hashIp = (ip: string | undefined): string | undefined =>
  ip ? crypto.createHash("sha256").update(`${process.env.IP_HASH_SALT ?? ""}:${ip}`).digest("hex").slice(0, 32) : undefined;

// Is the form taking sign-ups right now? Returns the reason if not.
export const formClosedReason = (form: IRegistrationForm, event: IEvent | null): string | null => {
  const now = Date.now();
  if (!event || !REGISTRATION_EVENT_STATUSES.includes(event.status)) return "Registrations for this event are closed";
  if (!form.isOpen) return "Registrations for this event are closed";
  if (form.opensAt && form.opensAt.getTime() > now) return "Registrations haven't opened yet";
  if (form.closesAt && form.closesAt.getTime() <= now) return "Registrations for this event are closed";
  if (form.maxRegistrations && form.registrationCount >= form.maxRegistrations) return "This event is full";
  return null;
};

export interface RegistrationInput {
  name: string;
  phoneNumber: string;
  email?: string;
  course?: string;
  studyYear?: StudyYear;
  answers: IAnswer[];
}

// Checks a submitted form against the form's settings. Returns clean data or an error message.
export const parseRegistrationInput = (form: IRegistrationForm, body: Record<string, unknown>): RegistrationInput | string => {
  const name = nonEmptyString(body.name);
  if (!name || name.length > 100) return "Please enter your name";

  const phoneNumber = typeof body.phoneNumber === "string" ? normalizePhone(body.phoneNumber) : "";
  if (!isValidPhone(phoneNumber)) return "Please enter a valid phone number";

  const result: RegistrationInput = { name, phoneNumber, answers: [] };

  if (form.askEmail) {
    const email = nonEmptyString(body.email)?.toLowerCase();
    if (email) {
      if (!isValidEmail(email)) return "Please enter a valid email";
      result.email = email;
    } else if (form.requireEmail) {
      return "Please enter your email";
    }
  }

  if (form.askCourse) {
    const course = nonEmptyString(body.course);
    if (course) result.course = course.slice(0, 100);
    if (body.studyYear !== undefined && body.studyYear !== "") {
      if (!STUDY_YEARS.includes(body.studyYear as StudyYear)) return "Please pick your year of study";
      result.studyYear = body.studyYear as StudyYear;
    }
  }

  // Answers arrive as { "<questionId>": "answer" }
  const answers = (body.answers && typeof body.answers === "object" ? body.answers : {}) as Record<string, unknown>;
  for (const question of form.questions) {
    const raw = answers[String(question._id)];
    const answer = typeof raw === "boolean" ? (raw ? "Yes" : "No") : nonEmptyString(raw);
    if (!answer) {
      if (question.required) return `Please answer: ${question.label}`;
      continue;
    }
    if (question.type === "Choice" && !question.options.includes(answer)) return `Please pick an option for: ${question.label}`;
    if (question.type === "YesNo" && answer !== "Yes" && answer !== "No") return `Please answer Yes or No: ${question.label}`;
    result.answers.push({ question: question._id, label: question.label, answer: answer.slice(0, 500) });
  }

  return result;
};

// Saves a registration: reserves a place on the form, creates the record, bumps the live counter.
// Returns the status code and body to send.
export const saveRegistration = async (
  form: IRegistrationForm,
  event: IEvent,
  input: RegistrationInput,
  meta: { source: RegistrationSource; ipHash?: string | undefined; addedBy?: string | undefined }
): Promise<{ status: number; body: Record<string, unknown> }> => {
  // Already registered? Say so kindly instead of failing.
  const existing = await RegistrationModel.findOne({ event: event._id, phoneNumber: input.phoneNumber }).select("_id");
  if (existing) return { status: 200, body: { message: "You're already registered for this event", alreadyRegistered: true } };

  // Reserve a place (respects maxRegistrations even with many people submitting at once)
  const slotFilter: Record<string, unknown> = { _id: form._id };
  if (form.maxRegistrations) slotFilter.registrationCount = { $lt: form.maxRegistrations };
  const reserved = await RegistrationFormModel.updateOne(slotFilter, { $inc: { registrationCount: 1 } });
  if (reserved.modifiedCount === 0) return { status: 400, body: { message: "This event is full" } };

  try {
    const registration = await RegistrationModel.create({
      form: form._id,
      event: event._id,
      campaign: event.campaign,
      campus: event.campus,
      ...input,
      consent: true,
      consentText: form.consentText,
      consentAt: new Date(),
      source: meta.source,
      ...(meta.ipHash ? { ipHash: meta.ipHash } : {}),
      ...(meta.addedBy ? { addedBy: new Types.ObjectId(meta.addedBy) } : {}),
    });

    // "Registrations 312 / 500" on the live feed
    if (event.metricType === "Registrations") {
      await EventModel.updateOne({ _id: event._id, status: { $in: ["Live", "ProofDue"] } }, { $inc: { metricCount: 1 } });
    }

    return { status: 201, body: { message: "You're registered! See you at the event.", registrationId: registration._id } };
  } catch (error) {
    await RegistrationFormModel.updateOne({ _id: form._id }, { $inc: { registrationCount: -1 } });
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      return { status: 200, body: { message: "You're already registered for this event", alreadyRegistered: true } };
    }
    throw error;
  }
};

// "98•••••210" for crew screens
export const maskPhone = (phone: string): string =>
  phone.length > 5 ? `${phone.slice(0, 2)}${"•".repeat(phone.length - 5)}${phone.slice(-3)}` : phone;
