import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const REGISTRATION_SOURCES = ["QR", "Link", "Manual"] as const;
export const STUDY_YEARS = ["1", "2", "3", "4", "5", "PG", "Other"] as const;

export type RegistrationSource = (typeof REGISTRATION_SOURCES)[number];
export type StudyYear = (typeof STUDY_YEARS)[number];

export interface IAnswer {
  question: Types.ObjectId; // the form question's _id
  label: string; // copied, so old answers still make sense if the form changes
  answer: string;
}

// One student who signed up at an event
export interface IRegistration extends Document {
  form: Types.ObjectId;
  event: Types.ObjectId;
  campaign: Types.ObjectId;
  campus: Types.ObjectId;
  name: string;
  phoneNumber: string;
  email?: string;
  course?: string; // "B.Tech CSE"
  studyYear?: StudyYear;
  answers: IAnswer[];
  consent: boolean; // ticked the consent box (required)
  consentText: string; // exactly what they agreed to
  consentAt: Date;
  source: RegistrationSource;
  attended: boolean; // ticked at the stall by the crew
  attendedAt?: Date;
  ipHash?: string; // hashed, only used to spot spam
  addedBy?: Types.ObjectId; // crew / office user, for Manual entries
}

const answerSchema = new Schema<IAnswer>(
  {
    question: { type: Schema.Types.ObjectId, required: true },
    label: { type: String, required: true, trim: true },
    answer: { type: String, required: true, trim: true, maxlength: 500 },
  },
  { _id: false }
);

const registrationSchema = new Schema<IRegistration>(
  {
    form: { type: Schema.Types.ObjectId, ref: "RegistrationForm", required: true },
    event: { type: Schema.Types.ObjectId, ref: "Event", required: true },
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
    campus: { type: Schema.Types.ObjectId, ref: "Campus", required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    phoneNumber: {
      type: String,
      required: true,
      trim: true,
      match: [/^\+?\d{10,13}$/, "Enter a valid phone number"],
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email"],
    },
    course: { type: String, trim: true, maxlength: 100 },
    studyYear: { type: String, enum: STUDY_YEARS },
    answers: { type: [answerSchema], default: [] },
    consent: { type: Boolean, required: true },
    consentText: { type: String, required: true },
    consentAt: { type: Date, required: true, default: Date.now },
    source: { type: String, enum: REGISTRATION_SOURCES, default: "Link" },
    attended: { type: Boolean, default: false },
    attendedAt: { type: Date },
    ipHash: { type: String },
    addedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

registrationSchema.pre("validate", function () {
  if (this.consent !== true) this.invalidate("consent", "Please accept the consent to register");
});

// One registration per phone number per event
registrationSchema.index({ event: 1, phoneNumber: 1 }, { unique: true });
// Lists and exports per event / campaign, and spam checks
registrationSchema.index({ event: 1, createdAt: -1 });
registrationSchema.index({ campaign: 1, createdAt: -1 });
registrationSchema.index({ ipHash: 1, createdAt: -1 });

const RegistrationModel: Model<IRegistration> = mongoose.model<IRegistration>("Registration", registrationSchema);

export default RegistrationModel;
