// import mongoose from "mongoose";
// import bcrypt from "bcryptjs";
// import jwt from "jsonwebtoken";

// interface IUser extends mongoose.Document {
//     name: string,
//     role: "Admin" | "Manager" | "POC" | "EventLead" | "Volunteer" | "Vendor",
//     email: string,
//     phoneNumber: string,
//     password: string,
//     createJWT(): Promise<string>,
//     comparePassword(candidatePassword: string): Promise<boolean>
// }

// const userSchema = new mongoose.Schema({
//     name: { type: String, required: true },
//     role: { type: String, enum: ["Admin", "Manager", "POC", "EventLead", "Volunteer", "Vendor"], required: true },
//     email: { type: String, required: true, unique: true },
//     phoneNumber: { type: String, required: true, unique: true },
//     password: { type: String, required: true }
// },{ timestamps: true });

// userSchema.pre('save', async function() {
//     if (this.isNew) {
//         (this as any)._wasNew = true;
//     }

//     if(!this.isModified('password')) {
//         return;
//     }

//     try {
//         const salt = await bcrypt.genSalt(10);
//         this.password = await bcrypt.hash(this.password, salt);
//         return;
//     } catch (err) {
//         throw new Error('Error in hashing password');
//     }
// });

// userSchema.methods.createJWT = async function () {
//     return jwt.sign({ userId: this._id, role: this.role }, process.env.JWT_SECRET!, { expiresIn: process.env.JWT_LIFETIME as any });
// }

// userSchema.methods.comparePassword = async function (candidatePassword: string) {
//     return await bcrypt.compare(candidatePassword, this.password);
// }

// const UserModel = mongoose.model<IUser>("user", userSchema);

// export default UserModel;



import mongoose, { Schema, Document, Model, Types } from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

export const USER_ROLES = ["Admin", "Manager", "POC", "Volunteer", "Vendor"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const OFFICE_ROLES: UserRole[] = ["Admin", "Manager"];
export const FIELD_ROLES: UserRole[] = ["POC", "Volunteer", "Vendor"];

export interface IUser extends Document {
  name: string;
  role: UserRole;
  email: string;
  phoneNumber: string;
  password: string;
  isActive: boolean;
  lastLoginAt?: Date;
  otp?: string;
  otpExpiresAt?: Date;
  profile?: Types.ObjectId;
  profileModel?: "Poc" | "Volunteer" | "Vendor";
  createJWT(expiresIn?: string): string;
  comparePassword(candidatePassword: string): Promise<boolean>;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: USER_ROLES, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phoneNumber: { type: String, required: true, unique: true, trim: true },
    password: { type: String, required: true, minlength: 6, select: false },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date },
    otp: { type: String, select: false },
    otpExpiresAt: { type: Date, select: false },
    // Links to the person's POC / Volunteer / Vendor record (bank, UPI, KYC live there)
    profile: { type: Schema.Types.ObjectId, refPath: "profileModel" },
    profileModel: { type: String, enum: ["Poc", "Volunteer", "Vendor"] },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.password;
        delete ret.otp;
        delete ret.otpExpiresAt;
        return ret;
      },
    },
  }
);

userSchema.pre("save", async function () {
  if (this.isNew) (this as any)._wasNew = true;
  if (!this.isModified("password")) return;

  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.createJWT = function (expiresIn?: string): string {
  const lifetime = (expiresIn ?? process.env.JWT_LIFETIME ?? "12h") as NonNullable<
    jwt.SignOptions["expiresIn"]
  >;

  return jwt.sign({ userId: this._id, role: this.role }, process.env.JWT_SECRET!, {
    expiresIn: lifetime,
  });
};

userSchema.methods.comparePassword = function (candidatePassword: string): Promise<boolean> {
  return bcrypt.compare(candidatePassword, this.password);
};

const UserModel: Model<IUser> = mongoose.model<IUser>("User", userSchema);

export default UserModel;