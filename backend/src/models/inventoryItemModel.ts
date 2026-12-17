import mongoose, { Schema, Document, Model, Types } from "mongoose";

export const INVENTORY_CATEGORIES = ["Backdrop", "Furniture", "AV", "Sampling", "Branding", "Gaming", "Other"] as const;
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

// One kind of kit HYPEDIN owns, e.g. "10x10 Backdrop Frame" x 12 in the Mumbai warehouse
export interface IInventoryItem extends Document {
  code: string; // e.g. "BD-1010" (unique)
  name: string;
  category: InventoryCategory;
  unit: string; // "pcs", "sets", "boxes"
  warehouseCity: string; // where it's kept when not at an event
  totalQuantity: number; // owned and usable (damaged / lost units are removed from this)
  quantityOut: number; // currently at events (dispatched, not yet returned)
  available: number; // virtual: totalQuantity - quantityOut
  lowStockAt?: number; // warn when available drops to this
  notes?: string;
  isActive: boolean;
  createdBy: Types.ObjectId;
}

const inventoryItemSchema = new Schema<IInventoryItem>(
  {
    code: { type: String, required: true, uppercase: true, trim: true, match: [/^[A-Z0-9-]{2,20}$/, "Code can use letters, digits and - (2-20)"] },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    category: { type: String, enum: INVENTORY_CATEGORIES, default: "Other" },
    unit: { type: String, trim: true, default: "pcs", maxlength: 20 },
    warehouseCity: { type: String, required: true, trim: true },
    totalQuantity: { type: Number, required: true, min: 0, validate: { validator: Number.isInteger, message: "Must be a whole number" } },
    quantityOut: { type: Number, min: 0, default: 0, validate: { validator: Number.isInteger, message: "Must be a whole number" } },
    lowStockAt: { type: Number, min: 0 },
    notes: { type: String, trim: true, maxlength: 1000 },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } }
);

inventoryItemSchema.virtual("available").get(function (this: IInventoryItem) {
  return Math.max(0, this.totalQuantity - this.quantityOut);
});

inventoryItemSchema.pre("validate", function () {
  if (this.quantityOut > this.totalQuantity) {
    this.invalidate("totalQuantity", `${this.quantityOut} unit(s) are out at events, so the total can't be lower than that`);
  }
});

inventoryItemSchema.index({ code: 1 }, { unique: true });
inventoryItemSchema.index({ category: 1, name: 1 });
inventoryItemSchema.index({ warehouseCity: 1 });

const InventoryItemModel: Model<IInventoryItem> = mongoose.model<IInventoryItem>("InventoryItem", inventoryItemSchema);

export default InventoryItemModel;