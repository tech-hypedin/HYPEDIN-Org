import type { Request, Response } from "express";
import { Types } from "mongoose";
import InventoryItemModel, {
  INVENTORY_CATEGORIES,
  type IInventoryItem,
  type InventoryCategory,
} from "../models/inventoryItemModel.js";
import InventoryMovementModel, {
  EVENT_MOVEMENT_TYPES,
  MOVEMENT_TYPES,
  type MovementType,
} from "../models/inventoryMovementModel.js";
import EventModel, { type EventStatus, type IEvent } from "../models/eventModel.js";
import { accessibleCampaignIds, canAccessCampaign } from "../utils/campaignAccess.js";
import {
  escapeRegex,
  handleControllerError,
  isValidId,
  nonEmptyString,
  parseNumberInRange,
  parsePagination,
  queryString,
} from "../utils/requestHelpers.js";

const DUPLICATE_MESSAGE = "An item with this code already exists";
const MAX_QUANTITY = 100_000;
// Kit can be sent to events that haven't finished; returns / write-offs are allowed any time after
const DISPATCH_EVENT_STATUSES: EventStatus[] = ["Scheduled", "Live"];
// Writing stock off the books is Admin only
const ADMIN_ONLY_MOVEMENTS: MovementType[] = ["StockOut"];

const isCategory = (value: unknown): value is InventoryCategory => INVENTORY_CATEGORIES.includes(value as InventoryCategory);

const loadItem = async (res: Response, id: unknown): Promise<IInventoryItem | null> => {
  const item = isValidId(id) ? await InventoryItemModel.findById(id) : null;
  if (!item) res.status(404).json({ message: "Item not found" });
  return item;
};

const parseQuantity = (value: unknown, min = 1): number | null => {
  const quantity = parseNumberInRange(value, min, MAX_QUANTITY);
  return quantity !== null && Number.isInteger(quantity) ? quantity : null;
};

// Units of this item still out at this event: dispatched - returned - damaged - lost
const outAtEvent = async (itemId: Types.ObjectId, eventId: Types.ObjectId): Promise<{ dispatched: number; out: number }> => {
  const rows = await InventoryMovementModel.aggregate<{ _id: MovementType; quantity: number }>([
    { $match: { item: itemId, event: eventId } },
    { $group: { _id: "$type", quantity: { $sum: "$quantity" } } },
  ]);
  const sum = (type: MovementType) => rows.find((row) => row._id === type)?.quantity ?? 0;
  const dispatched = sum("Dispatch");
  return { dispatched, out: dispatched - sum("Return") - sum("Damaged") - sum("Lost") };
};

// Keeps the event's kit card ("10x10 Backdrop · 2 · Dispatched") in step with the warehouse
const syncEventKit = async (event: IEvent, item: IInventoryItem): Promise<void> => {
  const { dispatched, out } = await outAtEvent(item._id as Types.ObjectId, event._id as Types.ObjectId);
  const entry = event.inventory.find((kit) => kit.item.toLowerCase() === item.name.toLowerCase());

  if (dispatched === 0) {
    entry?.deleteOne();
  } else {
    const status = out > 0 ? (entry?.status === "OnSite" ? "OnSite" : "Dispatched") : "Returned";
    if (entry) {
      entry.quantity = dispatched;
      entry.status = status;
    } else {
      event.inventory.push({ item: item.name, quantity: dispatched, status });
    }
  }
  await event.save();
};

// ---------- GET /api/v1/inventory ----------
// Query: ?category=Backdrop&city=Mumbai&search=chiller&lowStock=true&includeInactive=true&page=1&limit=50

export const listItems = async (req: Request, res: Response): Promise<Response> => {
  try {
    const conditions: Record<string, unknown>[] = [];
    if (!(req.query.includeInactive === "true" && req.user?.role === "Admin")) conditions.push({ isActive: true });

    const category = queryString(req.query.category);
    if (category) {
      if (!isCategory(category)) return res.status(400).json({ message: `Category must be one of: ${INVENTORY_CATEGORIES.join(", ")}` });
      conditions.push({ category });
    }

    const city = queryString(req.query.city);
    if (city) conditions.push({ warehouseCity: new RegExp(`^${escapeRegex(city)}$`, "i") });

    const search = queryString(req.query.search);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      conditions.push({ $or: [{ name: pattern }, { code: pattern }] });
    }

    // Low stock: available (total - out) at or below the item's lowStockAt
    if (req.query.lowStock === "true") {
      conditions.push({
        lowStockAt: { $exists: true },
        $expr: { $lte: [{ $subtract: ["$totalQuantity", "$quantityOut"] }, "$lowStockAt"] },
      });
    }

    const filter = conditions.length ? { $and: conditions } : {};
    const { page, limit, skip } = parsePagination(req.query, 50, 200);

    const [items, total, totals] = await Promise.all([
      InventoryItemModel.find(filter).sort({ category: 1, name: 1 }).skip(skip).limit(limit),
      InventoryItemModel.countDocuments(filter),
      InventoryItemModel.aggregate<{ items: number; units: number; out: number; lowStock: number }>([
        { $match: { isActive: true } },
        {
          $group: {
            _id: null,
            items: { $sum: 1 },
            units: { $sum: "$totalQuantity" },
            out: { $sum: "$quantityOut" },
            lowStock: {
              $sum: {
                $cond: [
                  { $and: [{ $gt: ["$lowStockAt", null] }, { $lte: [{ $subtract: ["$totalQuantity", "$quantityOut"] }, "$lowStockAt"] }] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
    ]);

    return res.status(200).json({
      items: items.map((item) => ({
        ...item.toJSON(),
        isLowStock: item.lowStockAt !== undefined && item.totalQuantity - item.quantityOut <= item.lowStockAt,
      })),
      summary: { items: totals[0]?.items ?? 0, units: totals[0]?.units ?? 0, out: totals[0]?.out ?? 0, lowStock: totals[0]?.lowStock ?? 0 },
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, "List inventory", error);
  }
};

// ---------- GET /api/v1/inventory/:id ----------
// The item, where its units are right now (per event), and its latest movements

export const getItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const item = await loadItem(res, req.params.id);
    if (!item) return res;

    const [atEvents, movements] = await Promise.all([
      InventoryMovementModel.aggregate<{ _id: Types.ObjectId; out: number }>([
        { $match: { item: item._id, event: { $exists: true } } },
        {
          $group: {
            _id: "$event",
            out: { $sum: { $cond: [{ $eq: ["$type", "Dispatch"] }, "$quantity", { $multiply: ["$quantity", -1] }] } },
          },
        },
        { $match: { out: { $gt: 0 } } },
      ]),
      InventoryMovementModel.find({ item: item._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate("event", "code date")
        .populate("recordedBy", "name"),
    ]);

    const events = await EventModel.find({ _id: { $in: atEvents.map((row) => row._id) } })
      .select("code date venue status campus")
      .populate("campus", "name city")
      .lean();

    return res.status(200).json({
      item,
      atEvents: atEvents.map((row) => ({ event: events.find((event) => event._id.equals(row._id)), quantity: row.out })),
      movements,
    });
  } catch (error) {
    return handleControllerError(res, "Get inventory item", error);
  }
};

// ---------- POST /api/v1/inventory ----------
// Body: { code, name, category?, unit?, warehouseCity, totalQuantity?, lowStockAt?, notes? }
// The opening quantity is recorded as a StockIn movement.

export const createItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const body = req.body ?? {};
    const code = nonEmptyString(body.code);
    const name = nonEmptyString(body.name);
    const warehouseCity = nonEmptyString(body.warehouseCity);
    if (!code || !name || !warehouseCity) return res.status(400).json({ message: "Code, name and warehouse city are required" });

    if (body.category !== undefined && !isCategory(body.category)) {
      return res.status(400).json({ message: `Category must be one of: ${INVENTORY_CATEGORIES.join(", ")}` });
    }

    const opening = body.totalQuantity === undefined ? 0 : parseQuantity(body.totalQuantity, 0);
    if (opening === null) return res.status(400).json({ message: "Quantity must be a whole number" });

    const data: Record<string, unknown> = {
      code,
      name,
      warehouseCity,
      totalQuantity: opening,
      createdBy: req.user!.userId,
      ...(body.category ? { category: body.category } : {}),
    };

    const unit = nonEmptyString(body.unit);
    if (unit) data.unit = unit;
    const notes = nonEmptyString(body.notes);
    if (notes) data.notes = notes;
    if (body.lowStockAt !== undefined && body.lowStockAt !== null && body.lowStockAt !== "") {
      const lowStockAt = parseQuantity(body.lowStockAt, 0);
      if (lowStockAt === null) return res.status(400).json({ message: "Low-stock level must be a whole number" });
      data.lowStockAt = lowStockAt;
    }

    const item = await InventoryItemModel.create(data);
    if (opening > 0) {
      await InventoryMovementModel.create({
        item: item._id,
        type: "StockIn",
        quantity: opening,
        note: "Opening stock",
        totalAfter: opening,
        outAfter: 0,
        recordedBy: req.user!.userId,
      });
    }

    return res.status(201).json({ message: "Item added", item });
  } catch (error) {
    return handleControllerError(res, "Create inventory item", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/inventory/:id ----------
// Body: any of { code, name, category, unit, warehouseCity, lowStockAt, notes }
// Quantities only change through movements.

export const updateItem = async (req: Request, res: Response): Promise<Response> => {
  try {
    const item = await loadItem(res, req.params.id);
    if (!item) return res;
    const body = req.body ?? {};

    if (body.totalQuantity !== undefined || body.quantityOut !== undefined) {
      return res.status(400).json({ message: "Quantities change through stock movements (StockIn / StockOut / Dispatch...)" });
    }

    for (const field of ["code", "name", "unit", "warehouseCity"] as const) {
      if (body[field] === undefined) continue;
      const value = nonEmptyString(body[field]);
      if (!value) return res.status(400).json({ message: `${field} can't be empty` });
      item[field] = value;
    }

    if (body.category !== undefined) {
      if (!isCategory(body.category)) return res.status(400).json({ message: `Category must be one of: ${INVENTORY_CATEGORIES.join(", ")}` });
      item.category = body.category;
    }

    if (body.lowStockAt !== undefined) {
      if (body.lowStockAt === null || body.lowStockAt === "") item.set("lowStockAt", undefined);
      else {
        const lowStockAt = parseQuantity(body.lowStockAt, 0);
        if (lowStockAt === null) return res.status(400).json({ message: "Low-stock level must be a whole number" });
        item.lowStockAt = lowStockAt;
      }
    }

    if (body.notes !== undefined) {
      const notes = nonEmptyString(body.notes);
      if (notes) item.notes = notes;
      else item.set("notes", undefined);
    }

    await item.save();
    return res.status(200).json({ message: "Item updated", item });
  } catch (error) {
    return handleControllerError(res, "Update inventory item", error, DUPLICATE_MESSAGE);
  }
};

// ---------- PATCH /api/v1/inventory/:id/status ----------  (Admin)
// Body: { isActive }

export const setItemActive = async (req: Request, res: Response): Promise<Response> => {
  try {
    if (typeof req.body?.isActive !== "boolean") return res.status(400).json({ message: "isActive must be true or false" });
    const item = await loadItem(res, req.params.id);
    if (!item) return res;

    if (!req.body.isActive && item.quantityOut > 0) {
      return res.status(400).json({ message: `${item.quantityOut} unit(s) are still out at events. Return them first.` });
    }

    item.isActive = req.body.isActive;
    await item.save();
    return res.status(200).json({ message: item.isActive ? "Item restored" : "Item hidden", item });
  } catch (error) {
    return handleControllerError(res, "Inventory item status", error);
  }
};

// ---------- POST /api/v1/inventory/:id/movements ----------
// Body: { type, quantity, event? (Dispatch / Return / Damaged / Lost), note? (required for Damaged / Lost / StockOut) }

export const recordMovement = async (req: Request, res: Response): Promise<Response> => {
  try {
    const item = await loadItem(res, req.params.id);
    if (!item) return res;
    const body = req.body ?? {};

    const type = body.type as MovementType;
    if (!MOVEMENT_TYPES.includes(type)) return res.status(400).json({ message: `Type must be one of: ${MOVEMENT_TYPES.join(", ")}` });
    if (ADMIN_ONLY_MOVEMENTS.includes(type) && req.user?.role !== "Admin") {
      return res.status(403).json({ message: `Only an Admin can record ${type}` });
    }
    if (!item.isActive && type !== "Return") return res.status(400).json({ message: "This item is hidden" });

    const quantity = parseQuantity(body.quantity);
    if (quantity === null) return res.status(400).json({ message: "Quantity must be a whole number of 1 or more" });

    const note = nonEmptyString(body.note);
    if ((type === "Damaged" || type === "Lost" || type === "StockOut") && !note) {
      return res.status(400).json({ message: `Add a note for ${type}` });
    }

    // Event checks
    let event: IEvent | null = null;
    if (EVENT_MOVEMENT_TYPES.includes(type)) {
      event = isValidId(body.event) ? await EventModel.findById(body.event) : null;
      if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) {
        return res.status(404).json({ message: "Event not found" });
      }
      if (type === "Dispatch" && !DISPATCH_EVENT_STATUSES.includes(event.status)) {
        return res.status(400).json({ message: `Kit can't be sent to a ${event.status} event` });
      }
      if (type !== "Dispatch") {
        const { out } = await outAtEvent(item._id as Types.ObjectId, event._id as Types.ObjectId);
        if (quantity > out) {
          return res.status(400).json({ message: `Only ${out} ${item.unit} of ${item.name} are out at ${event.code}` });
        }
      }
    }

    // Change the numbers atomically, only if there's enough stock at this moment
    const available = { $subtract: ["$totalQuantity", "$quantityOut"] };
    const rules: Record<MovementType, { filter: Record<string, unknown>; inc: Record<string, number>; shortMessage: string }> = {
      Dispatch: {
        filter: { $expr: { $gte: [available, quantity] } },
        inc: { quantityOut: quantity },
        shortMessage: `Only ${item.totalQuantity - item.quantityOut} ${item.unit} available`,
      },
      Return: { filter: { quantityOut: { $gte: quantity } }, inc: { quantityOut: -quantity }, shortMessage: "Not that many are out" },
      Damaged: {
        filter: { quantityOut: { $gte: quantity }, totalQuantity: { $gte: quantity } },
        inc: { quantityOut: -quantity, totalQuantity: -quantity },
        shortMessage: "Not that many are out",
      },
      Lost: {
        filter: { quantityOut: { $gte: quantity }, totalQuantity: { $gte: quantity } },
        inc: { quantityOut: -quantity, totalQuantity: -quantity },
        shortMessage: "Not that many are out",
      },
      StockIn: { filter: {}, inc: { totalQuantity: quantity }, shortMessage: "" },
      StockOut: {
        filter: { $expr: { $gte: [available, quantity] } },
        inc: { totalQuantity: -quantity },
        shortMessage: `Only ${item.totalQuantity - item.quantityOut} ${item.unit} are in the warehouse`,
      },
    };
    const rule = rules[type];

    const updated = await InventoryItemModel.findOneAndUpdate(
      { _id: item._id, ...rule.filter },
      { $inc: rule.inc },
      { returnDocument: "after" }
    );
    if (!updated) return res.status(400).json({ message: rule.shortMessage || "Stock changed, please try again" });

    const movement = await InventoryMovementModel.create({
      item: item._id,
      type,
      quantity,
      ...(event ? { event: event._id, campaign: event.campaign } : {}),
      ...(note ? { note } : {}),
      totalAfter: updated.totalQuantity,
      outAfter: updated.quantityOut,
      recordedBy: req.user!.userId,
    });

    if (event) await syncEventKit(event, updated);

    return res.status(201).json({ message: `${type} recorded`, item: updated, movement });
  } catch (error) {
    return handleControllerError(res, "Record inventory movement", error);
  }
};

// ---------- GET /api/v1/inventory/:id/movements?page=&limit= ----------

export const listItemMovements = async (req: Request, res: Response): Promise<Response> => {
  try {
    const item = await loadItem(res, req.params.id);
    if (!item) return res;
    const { page, limit, skip } = parsePagination(req.query, 50, 200);

    const [movements, total] = await Promise.all([
      InventoryMovementModel.find({ item: item._id })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("event", "code date")
        .populate("recordedBy", "name"),
      InventoryMovementModel.countDocuments({ item: item._id }),
    ]);

    return res.status(200).json({ movements, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  } catch (error) {
    return handleControllerError(res, "Inventory movements", error);
  }
};

// ---------- GET /api/v1/inventory/events/:eventId ----------
// The kit for one event: sent, returned, damaged, lost and still out, per item

export const getEventKit = async (req: Request, res: Response): Promise<Response> => {
  try {
    const event = isValidId(req.params.eventId) ? await EventModel.findById(req.params.eventId).select("code campaign status") : null;
    if (!event || !canAccessCampaign(await accessibleCampaignIds(req), event.campaign)) {
      return res.status(404).json({ message: "Event not found" });
    }

    const rows = await InventoryMovementModel.aggregate<{ _id: { item: Types.ObjectId; type: MovementType }; quantity: number }>([
      { $match: { event: event._id } },
      { $group: { _id: { item: "$item", type: "$type" }, quantity: { $sum: "$quantity" } } },
    ]);

    const itemIds = [...new Set(rows.map((row) => String(row._id.item)))];
    const items = await InventoryItemModel.find({ _id: { $in: itemIds } }).select("code name unit category").lean();

    const kit = items.map((item) => {
      const sum = (type: MovementType) =>
        rows.find((row) => row._id.item.equals(item._id) && row._id.type === type)?.quantity ?? 0;
      const dispatched = sum("Dispatch");
      const returned = sum("Return");
      const damaged = sum("Damaged");
      const lost = sum("Lost");
      return { item, dispatched, returned, damaged, lost, stillOut: dispatched - returned - damaged - lost };
    });

    return res.status(200).json({
      event: { _id: event._id, code: event.code, status: event.status },
      kit,
      allReturned: kit.every((line) => line.stillOut === 0),
    });
  } catch (error) {
    return handleControllerError(res, "Event kit", error);
  }
};
