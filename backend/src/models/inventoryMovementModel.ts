import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const MOVEMENT_TYPES = [
  "Dispatch", // warehouse -> event (quantityOut goes up)
  "Return", // event -> warehouse (quantityOut goes down)
  "Damaged", // written off after an event (quantityOut and totalQuantity go down)
  "Lost", // same as Damaged, but missing
  "StockIn", // bought / repaired (totalQuantity goes up)
  "StockOut", // sold / scrapped from the warehouse (totalQuantity goes down)
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

// Movements that belong to an event
export const EVENT_MOVEMENT_TYPES: MovementType[] = ["Dispatch", "Return", "Damaged", "Lost"];

// The stock ledger: every change to an item's numbers is one entry (never edited, never deleted)
export interface IInventoryMovement extends Document {
  item: Types.ObjectId;
  type: MovementType;
  quantity: number; // always positive; the type says which way it goes
  event?: Types.ObjectId; // for Dispatch / Return / Damaged / Lost
  campaign?: Types.ObjectId;
  note?: string;
  // The item's numbers right after this movement, for an easy-to-read history
  totalAfter: number;
  outAfter: number;
  recordedBy: Types.ObjectId;
}

const inventoryMovementSchema = new Schema<IInventoryMovement>(
  {
    item: { type: Schema.Types.ObjectId, ref: "InventoryItem", required: true },
    type: { type: String, enum: MOVEMENT_TYPES, required: true },
    quantity: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: "Must be a whole number" } },
    event: { type: Schema.Types.ObjectId, ref: "Event" },
    campaign: { type: Schema.Types.ObjectId, ref: "Campaign" },
    note: { type: String, trim: true, maxlength: 500 },
    totalAfter: { type: Number, required: true, min: 0 },
    outAfter: { type: Number, required: true, min: 0 },
    recordedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

inventoryMovementSchema.pre("validate", function () {
  const needsEvent = EVENT_MOVEMENT_TYPES.includes(this.type);
  if (needsEvent && !this.event) this.invalidate("event", `${this.type} needs an event`);
  if (!needsEvent && this.event) this.invalidate("event", `${this.type} isn't linked to an event`);
  if ((this.type === "Damaged" || this.type === "Lost" || this.type === "StockOut") && !this.note) {
    this.invalidate("note", `Add a note for ${this.type}`);
  }
});

// An item's history, an event's kit, a campaign's kit
inventoryMovementSchema.index({ item: 1, createdAt: -1 });
inventoryMovementSchema.index({ event: 1, item: 1 });
inventoryMovementSchema.index({ campaign: 1, createdAt: -1 });

const InventoryMovementModel: Model<IInventoryMovement> = mongoose.model<IInventoryMovement>(
  "InventoryMovement",
  inventoryMovementSchema
);

export default InventoryMovementModel;