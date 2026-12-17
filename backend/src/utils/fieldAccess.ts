import type { Request } from "express";
import { Types } from "mongoose";
import UserModel from "../models/userModel.js";
import AssignmentModel, { type IAssignment } from "../models/assignmentModel.js";
import type { IEvent } from "../models/eventModel.js";

export type FieldProfileModel = "Poc" | "Volunteer" | "Vendor";

export interface FieldContext {
  userId: Types.ObjectId;
  profileId: Types.ObjectId;
  profileModel: FieldProfileModel;
}

export interface FieldEventAccess {
  isPoc: boolean; // the campus POC for this event
  assignments: IAssignment[]; // this person's crew bookings on the event (vendors can have several)
  hasAccess: boolean;
}

// The logged-in field user's Poc / Volunteer / Vendor profile, or null if none is linked
export const getFieldContext = async (req: Request): Promise<FieldContext | null> => {
  if (!req.user) return null;
  const user = await UserModel.findById(req.user.userId).select("profile profileModel").lean();
  if (!user?.profile || !user.profileModel) return null;
  return {
    userId: new Types.ObjectId(req.user.userId),
    profileId: user.profile as Types.ObjectId,
    profileModel: user.profileModel,
  };
};

// Filter that finds this person's assignments
export const assignmentOwnerFilter = (ctx: FieldContext): Record<string, unknown> | null => {
  if (ctx.profileModel === "Volunteer") return { volunteer: ctx.profileId };
  if (ctx.profileModel === "Vendor") return { vendor: ctx.profileId };
  return null;
};

// What this person may do on an event
export const getFieldEventAccess = async (ctx: FieldContext, event: IEvent): Promise<FieldEventAccess> => {
  const isPoc = ctx.profileModel === "Poc" && Boolean(event.poc?.equals(ctx.profileId));
  const owner = assignmentOwnerFilter(ctx);
  const assignments = owner
    ? await AssignmentModel.find({ event: event._id, ...owner, status: { $nin: ["Cancelled"] } })
    : [];
  return { isPoc, assignments, hasAccess: isPoc || assignments.length > 0 };
};
