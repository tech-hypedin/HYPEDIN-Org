import type { Request } from "express";
import { Types } from "mongoose";
import CampaignModel from "../models/campaignModel.js";

// Admins see every campaign (null = no limit); Managers only the campaigns they're assigned to
export const accessibleCampaignIds = async (req: Request): Promise<Types.ObjectId[] | null> => {
  if (req.user?.role !== "Manager") return null;
  const campaigns = await CampaignModel.find({ managers: new Types.ObjectId(req.user.userId) })
    .select("_id")
    .lean();
  return campaigns.map((campaign) => campaign._id as Types.ObjectId);
};

export const canAccessCampaign = (
  allowed: Types.ObjectId[] | null,
  campaignId: Types.ObjectId | string
): boolean => allowed === null || allowed.some((id) => id.equals(campaignId));
