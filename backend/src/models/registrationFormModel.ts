import mongoose, { Schema, Document, Model, Types } from "mongoose";
import crypto from "node:crypto";

export const QUESTION_TYPES = ["Text", "Choice", "YesNo"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const DEFAULT_CONSENT_TEXT =
  "I agree to be contacted by HYPEDIN and the brand about this event and related offers. I can opt out at any time.";

export interface IFormQuestion {
  _id: Types.ObjectId;
  label: string; // e.g. "Which flavour did you try?"
  type: QuestionType;
  options: string[]; // for Choice
  required: boolean;
}

// The public sign-up page for one event (opened from a QR code / link: /r/<slug>)
export interface IRegistrationForm extends Document {
  event: Types.ObjectId;
  campaign: Types.ObjectId;
  slug: string; // random, unguessable: "k3v9q2xa"
  isOpen: boolean;
  title: string; // "Register for the Thums Up Campus Fest"
  description?: string;
  askEmail: boolean;
  requireEmail: boolean;
  askCourse: boolean; // course / branch and year of study
  questions: Types.DocumentArray<IFormQuestion & Document>;
  consentText: string; // shown next to the consent checkbox; copied onto each registration
  opensAt?: Date;
  closesAt?: Date;
  maxRegistrations?: number;
  registrationCount: number; // kept up to date by the APIs
  createdBy: Types.ObjectId;
}

// 8 characters, no look-alikes (0/O, 1/l)
const SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
export const newFormSlug = (): string =>
  Array.from(crypto.randomBytes(8), (byte) => SLUG_ALPHABET[byte % SLUG_ALPHABET.length]).join("");

const questionSchema = new Schema<IFormQuestion>({
  label: { type: String, required: true, trim: true, maxlength: 200 },
  type: { type: String, enum: QUESTION_TYPES, default: "Text" },
  options: { type: [{ type: String, trim: true, maxlength: 100 }], default: [] },
  required: { type: Boolean, default: false },
});

const registrationFormSchema = new Schema<IRegistrationForm>(
  {
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
    slug: { type: String, required: true, lowercase: true, trim: true, default: newFormSlug },
    isOpen: { type: Boolean, default: true },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    description: { type: String, trim: true, maxlength: 1000 },
    askEmail: { type: Boolean, default: true },
    requireEmail: { type: Boolean, default: false },
    askCourse: { type: Boolean, default: true },
    questions: { type: [questionSchema], default: [] },
    consentText: { type: String, trim: true, default: DEFAULT_CONSENT_TEXT, maxlength: 1000 },
    opensAt: { type: Date },
    closesAt: { type: Date },
    maxRegistrations: { type: Number, min: 1 },
    registrationCount: { type: Number, min: 0, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

registrationFormSchema.pre("validate", function () {
  if (this.requireEmail && !this.askEmail) this.askEmail = true;
  if (this.opensAt && this.closesAt && this.closesAt <= this.opensAt) {
    this.invalidate("closesAt", "Closing time must be after the opening time");
  }
  if (this.questions.length > 10) this.invalidate("questions", "A form can have at most 10 questions");
  this.questions.forEach((question, index) => {
    if (question.type === "Choice" && question.options.length < 2) {
      this.invalidate(`questions.${index}.options`, `"${question.label}" needs at least 2 options`);
    }
  });
});

// One form per event; slugs are the public address
registrationFormSchema.index({ event: 1 }, { unique: true });
registrationFormSchema.index({ slug: 1 }, { unique: true });
registrationFormSchema.index({ campaign: 1 });

const RegistrationFormModel: Model<IRegistrationForm> = mongoose.model<IRegistrationForm>(
  "RegistrationForm",
  registrationFormSchema
);

export default RegistrationFormModel;