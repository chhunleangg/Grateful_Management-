import { and, eq, isNull, sql } from 'drizzle-orm';
import type {
  AssignmentRow,
  AssignmentValues,
  DriverPaymentRow,
  DriverPaymentValues,
  DriverRow,
  DriverValues,
  FleetDocType,
  FleetDocumentRow,
  VehicleRow,
  VehicleValues,
} from '@gs/shared';
import type { Request } from 'express';
import { db } from '../../db/client';
import {
  containerSealPlans,
  containers,
  driverPayments,
  drivers,
  fleetDocuments,
  shipments,
  vehicles,
} from '../../db/schema';
import { audit } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import { isoTs, queryRows, whereAll } from '../../lib/listing';
import { assertClientVisible, clientCondition, scopeClients } from '../../lib/clientScope';
import { SEAL_PLAN_ROWS } from '../sealPlans/service';

/* ------------------------------ Drivers ------------------------------ */

/** Trips = containers assigned to the driver; their cost against what was paid. */
const DRIVER_SELECT = sql`
  SELECT d.id, d.full_name AS "fullName", d.phone, d.phone2, d.id_card_no AS "idCardNo",
         d.licence_no AS "licenceNo", d.licence_class AS "licenceClass",
         to_char(d.licence_expiry, 'YYYY-MM-DD') AS "licenceExpiry", d.company,
         d.default_vehicle_id AS "defaultVehicleId", v.plate_no AS "defaultPlateNo", d.status, d.note,
         coalesce(t.n, 0)::int AS trips, coalesce(t.cost, 0)::text AS "tripCost",
         coalesce(p.paid, 0)::text AS paid,
         (coalesce(t.cost, 0) - coalesce(p.paid, 0))::text AS balance,
         coalesce(dc.n, 0)::int AS "docCount",
         to_char(nullif(least(coalesce(d.licence_expiry, 'infinity'::date), coalesce(dc.next, 'infinity'::date)), 'infinity'::date), 'YYYY-MM-DD') AS "nextExpiry"
  FROM drivers d
  LEFT JOIN vehicles v ON v.id = d.default_vehicle_id AND v.deleted_at IS NULL
  LEFT JOIN LATERAL (SELECT count(*) AS n, sum(sp.trip_cost) AS cost FROM container_seal_plans sp WHERE sp.driver_id = d.id) t ON true
  LEFT JOIN LATERAL (SELECT sum(x.amount) AS paid FROM driver_payments x WHERE x.driver_id = d.id AND x.deleted_at IS NULL) p ON true
  LEFT JOIN LATERAL (SELECT count(*) AS n, min(f.expiry_date) AS next FROM fleet_documents f WHERE f.driver_id = d.id AND f.deleted_at IS NULL) dc ON true`;

export function listDrivers(): Promise<DriverRow[]> {
  return queryRows<DriverRow>(
    db,
    sql`${DRIVER_SELECT} WHERE d.deleted_at IS NULL ORDER BY d.status, d.full_name`,
  );
}

async function getDriver(id: string): Promise<DriverRow> {
  const [row] = await queryRows<DriverRow>(
    db,
    sql`${DRIVER_SELECT} WHERE d.id = ${id} AND d.deleted_at IS NULL`,
  );
  if (!row) throw notFound('Driver');
  return row;
}

export async function saveDriver(
  id: string | null,
  input: DriverValues,
  req: Request,
): Promise<DriverRow> {
  const saved = await db.transaction(async (tx) => {
    if (id) {
      const [before] = await tx
        .select()
        .from(drivers)
        .where(and(eq(drivers.id, id), isNull(drivers.deletedAt)));
      if (!before) throw notFound('Driver');
      await tx.update(drivers).set(input).where(eq(drivers.id, id));
      await audit(
        tx,
        { action: 'UPDATE', entity: 'driver', entityId: id, before, after: input },
        req,
      );
      return id;
    }
    const [row] = await tx.insert(drivers).values(input).returning({ id: drivers.id });
    await audit(tx, { action: 'CREATE', entity: 'driver', entityId: row!.id, after: input }, req);
    return row!.id;
  });
  return getDriver(saved);
}

export async function deleteDriver(id: string, req: Request): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx
      .update(drivers)
      .set({ deletedAt: new Date() })
      .where(and(eq(drivers.id, id), isNull(drivers.deletedAt)))
      .returning();
    if (!before) throw notFound('Driver');
    // Upcoming containers lose the driver; trips already driven keep it for the payments.
    await tx.execute(
      sql`UPDATE container_seal_plans SET driver_id = NULL
          WHERE driver_id = ${id} AND (loading_date IS NULL OR loading_date >= current_date)`,
    );
    await audit(tx, { action: 'DELETE', entity: 'driver', entityId: id, before }, req);
  });
}

/* ------------------------------ Vehicles ------------------------------ */

const VEHICLE_SELECT = sql`
  SELECT v.id, v.plate_no AS "plateNo", v.kind, v.make_model AS "makeModel", v.owner, v.capacity,
         to_char(v.registration_expiry, 'YYYY-MM-DD') AS "registrationExpiry",
         to_char(v.insurance_expiry, 'YYYY-MM-DD') AS "insuranceExpiry",
         to_char(v.inspection_expiry, 'YYYY-MM-DD') AS "inspectionExpiry", v.status, v.note,
         (SELECT count(*) FROM container_seal_plans sp WHERE sp.vehicle_id = v.id)::int AS trips,
         coalesce(dc.n, 0)::int AS "docCount",
         to_char(nullif(least(coalesce(v.registration_expiry, 'infinity'::date), coalesce(v.insurance_expiry, 'infinity'::date),
           coalesce(v.inspection_expiry, 'infinity'::date), coalesce(dc.next, 'infinity'::date)), 'infinity'::date), 'YYYY-MM-DD') AS "nextExpiry"
  FROM vehicles v
  LEFT JOIN LATERAL (SELECT count(*) AS n, min(f.expiry_date) AS next FROM fleet_documents f WHERE f.vehicle_id = v.id AND f.deleted_at IS NULL) dc ON true`;

export function listVehicles(): Promise<VehicleRow[]> {
  return queryRows<VehicleRow>(
    db,
    sql`${VEHICLE_SELECT} WHERE v.deleted_at IS NULL ORDER BY v.status, v.plate_no`,
  );
}

async function plateTaken(plateNo: string, except: string | null) {
  const [row] = await queryRows<{ id: string }>(
    db,
    sql`SELECT id FROM vehicles WHERE upper(plate_no) = upper(${plateNo}) AND deleted_at IS NULL
        ${except ? sql`AND id <> ${except}` : sql``}`,
  );
  return !!row;
}

export async function saveVehicle(
  id: string | null,
  input: VehicleValues,
  req: Request,
): Promise<VehicleRow> {
  if (await plateTaken(input.plateNo, id))
    throw conflict(`Plate ${input.plateNo} is already listed`);
  const saved = await db.transaction(async (tx) => {
    if (id) {
      const [before] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, id), isNull(vehicles.deletedAt)));
      if (!before) throw notFound('Vehicle');
      await tx.update(vehicles).set(input).where(eq(vehicles.id, id));
      await audit(
        tx,
        { action: 'UPDATE', entity: 'vehicle', entityId: id, before, after: input },
        req,
      );
      return id;
    }
    const [row] = await tx.insert(vehicles).values(input).returning({ id: vehicles.id });
    await audit(tx, { action: 'CREATE', entity: 'vehicle', entityId: row!.id, after: input }, req);
    return row!.id;
  });
  const [row] = await queryRows<VehicleRow>(db, sql`${VEHICLE_SELECT} WHERE v.id = ${saved}`);
  return row!;
}

export async function deleteVehicle(id: string, req: Request): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx
      .update(vehicles)
      .set({ deletedAt: new Date() })
      .where(and(eq(vehicles.id, id), isNull(vehicles.deletedAt)))
      .returning();
    if (!before) throw notFound('Vehicle');
    await tx.execute(
      sql`UPDATE container_seal_plans SET vehicle_id = NULL
          WHERE vehicle_id = ${id} AND (loading_date IS NULL OR loading_date >= current_date)`,
    );
    await tx.execute(
      sql`UPDATE drivers SET default_vehicle_id = NULL WHERE default_vehicle_id = ${id}`,
    );
    await audit(tx, { action: 'DELETE', entity: 'vehicle', entityId: id, before }, req);
  });
}

/* ------------------------------ Documents ------------------------------ */

const DOC_SELECT = sql`
  SELECT f.id, f.driver_id AS "driverId", f.vehicle_id AS "vehicleId", f.doc_type AS "docType", f.title,
         f.original_name AS "originalName", f.mime_type AS "mimeType", f.size_bytes AS "sizeBytes",
         to_char(f.expiry_date, 'YYYY-MM-DD') AS "expiryDate", u.full_name AS "uploadedBy",
         ${isoTs('f.created_at')} AS "createdAt"
  FROM fleet_documents f LEFT JOIN users u ON u.id = f.uploaded_by_id`;

export async function listDocuments(owner: {
  driverId?: string | undefined;
  vehicleId?: string | undefined;
}): Promise<FleetDocumentRow[]> {
  const c = [sql`f.deleted_at IS NULL`];
  if (owner.driverId) c.push(sql`f.driver_id = ${owner.driverId}`);
  if (owner.vehicleId) c.push(sql`f.vehicle_id = ${owner.vehicleId}`);
  const rows = await queryRows<FleetDocumentRow>(
    db,
    sql`${DOC_SELECT} ${whereAll(c)} ORDER BY f.created_at DESC`,
  );
  return rows.map((r) => ({ ...r, sizeBytes: Number(r.sizeBytes) }));
}

export async function addDocument(
  meta: {
    driverId: string | null;
    vehicleId: string | null;
    docType: FleetDocType;
    title: string;
    expiryDate: string | null;
  },
  file: { originalName: string; mimeType: string; sizeBytes: number; key: string; sha256: string },
  req: Request,
): Promise<FleetDocumentRow> {
  const owner = meta.driverId
    ? await db
        .select({ id: drivers.id })
        .from(drivers)
        .where(and(eq(drivers.id, meta.driverId), isNull(drivers.deletedAt)))
    : await db
        .select({ id: vehicles.id })
        .from(vehicles)
        .where(and(eq(vehicles.id, meta.vehicleId!), isNull(vehicles.deletedAt)));
  if (!owner.length) throw notFound(meta.driverId ? 'Driver' : 'Vehicle');
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(fleetDocuments)
      .values({
        ...meta,
        originalName: file.originalName.slice(0, 200),
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        storageKey: file.key,
        sha256: file.sha256,
        uploadedById: req.auth?.userId ?? null,
      })
      .returning({ id: fleetDocuments.id });
    await audit(
      tx,
      { action: 'CREATE', entity: 'fleet_document', entityId: row!.id, after: meta },
      req,
    );
    return row!.id;
  });
  const [row] = await queryRows<FleetDocumentRow>(db, sql`${DOC_SELECT} WHERE f.id = ${id}`);
  return { ...row!, sizeBytes: Number(row!.sizeBytes) };
}

export async function documentFile(id: string) {
  const [d] = await db
    .select()
    .from(fleetDocuments)
    .where(and(eq(fleetDocuments.id, id), isNull(fleetDocuments.deletedAt)));
  if (!d) throw notFound('File');
  return d;
}

export async function deleteDocument(id: string, req: Request): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx
      .update(fleetDocuments)
      .set({ deletedAt: new Date() })
      .where(and(eq(fleetDocuments.id, id), isNull(fleetDocuments.deletedAt)))
      .returning();
    if (!before) throw notFound('File');
    await audit(tx, { action: 'DELETE', entity: 'fleet_document', entityId: id, before }, req);
  });
}

/* ------------------------------ Assignments ------------------------------ */

/**
 * The containers to drive between two days (by loading date, else ETD), with the driver,
 * truck and trip cost assigned to each.
 */
export function listAssignments(from: string, to: string, req: Request): Promise<AssignmentRow[]> {
  const c = [sql`coalesce(r."loadingDate", r.etd) BETWEEN ${from} AND ${to}`];
  const scoped = clientCondition(sql`r."clientId"`, scopeClients(req, undefined, 'sealplans'));
  if (scoped) c.push(scoped);
  return queryRows<AssignmentRow>(
    db,
    sql`
    SELECT r.id AS "planId", r."shipmentId", r."shipmentReference", r."containerNo", r.size::text AS size,
           r."clientCode", r."clientName", r."bookingNo", r."vesselName", r."portName", r."deliverTo",
           r.depot, r.etd, r."loadingDate", sp.driver_id AS "driverId", d.full_name AS "driverName",
           d.phone AS "driverPhone", sp.vehicle_id AS "vehicleId", v.plate_no AS "plateNo",
           sp.trip_cost::text AS "tripCost", r."sealVerifiedAt"
    FROM ${SEAL_PLAN_ROWS} r
    LEFT JOIN container_seal_plans sp ON sp.id = r.id
    LEFT JOIN drivers d ON d.id = sp.driver_id
    LEFT JOIN vehicles v ON v.id = sp.vehicle_id
    ${whereAll(c)}
    ORDER BY coalesce(r."loadingDate", r.etd), r."shipmentReference" NULLS LAST, r."containerNo"
    LIMIT 1000`,
  );
}

/**
 * Assigns (or clears) a container's driver, truck and trip cost. The seal plan's Truck by,
 * Driver phone and Truck no. follow, so Operations see who drives it in Seal Plans.
 */
export async function assign(input: AssignmentValues, req: Request): Promise<void> {
  await db.transaction(async (tx) => {
    let planId: string;
    if (input.id) {
      const [plan] = await tx
        .select({ id: containerSealPlans.id, clientId: containerSealPlans.clientId })
        .from(containerSealPlans)
        .where(and(eq(containerSealPlans.id, input.id), isNull(containerSealPlans.shipmentId)));
      if (!plan) throw notFound('Seal plan');
      assertClientVisible(req, plan.clientId, 'Seal plan', 'sealplans');
      planId = plan.id;
    } else {
      const [ship] = await tx
        .select({ clientId: shipments.clientId, direction: shipments.direction })
        .from(shipments)
        .where(and(eq(shipments.id, input.shipmentId!), isNull(shipments.deletedAt)));
      if (!ship || ship.direction !== 'EXPORT') throw notFound('Shipment');
      assertClientVisible(req, ship.clientId, 'Shipment', 'sealplans');
      const [ctr] = await tx
        .select({ id: containers.id })
        .from(containers)
        .where(
          and(
            eq(containers.shipmentId, input.shipmentId!),
            eq(containers.containerNo, input.containerNo!),
          ),
        );
      if (!ctr) throw notFound('Container');
      const [plan] = await tx
        .insert(containerSealPlans)
        .values({ shipmentId: input.shipmentId!, containerNo: input.containerNo! })
        .onConflictDoUpdate({
          target: [containerSealPlans.shipmentId, containerSealPlans.containerNo],
          set: { containerNo: input.containerNo! },
        })
        .returning({ id: containerSealPlans.id });
      planId = plan!.id;
    }
    const [driver] = input.driverId
      ? await tx
          .select()
          .from(drivers)
          .where(and(eq(drivers.id, input.driverId), isNull(drivers.deletedAt)))
      : [];
    if (input.driverId && !driver) throw notFound('Driver');
    const [vehicle] = input.vehicleId
      ? await tx
          .select()
          .from(vehicles)
          .where(and(eq(vehicles.id, input.vehicleId), isNull(vehicles.deletedAt)))
      : [];
    if (input.vehicleId && !vehicle) throw notFound('Vehicle');
    await tx
      .update(containerSealPlans)
      .set({
        driverId: input.driverId,
        vehicleId: input.vehicleId,
        tripCost: input.tripCost,
        ...(driver
          ? { truckBy: driver.company ?? driver.fullName, driverPhone: driver.phone }
          : {}),
        ...(vehicle ? { truckNo: vehicle.plateNo } : {}),
      })
      .where(eq(containerSealPlans.id, planId));
    await audit(
      tx,
      {
        action: 'UPDATE',
        entity: 'container_seal_plan',
        entityId: planId,
        after: { assignment: input },
      },
      req,
    );
  });
}

/* ------------------------------ Payments ------------------------------ */

const PAYMENT_SELECT = sql`
  SELECT p.id, p.driver_id AS "driverId", d.full_name AS "driverName",
         to_char(p.paid_on, 'YYYY-MM-DD') AS "paidOn", p.amount::text AS amount, p.method, p.reference,
         p.note, u.full_name AS "createdBy"
  FROM driver_payments p JOIN drivers d ON d.id = p.driver_id
  LEFT JOIN users u ON u.id = p.created_by_id`;

export function listPayments(driverId: string | undefined): Promise<DriverPaymentRow[]> {
  const c = [sql`p.deleted_at IS NULL`];
  if (driverId) c.push(sql`p.driver_id = ${driverId}`);
  return queryRows<DriverPaymentRow>(
    db,
    sql`${PAYMENT_SELECT} ${whereAll(c)} ORDER BY p.paid_on DESC, p.created_at DESC LIMIT 500`,
  );
}

export async function addPayment(input: DriverPaymentValues, req: Request): Promise<void> {
  await getDriver(input.driverId);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(driverPayments)
      .values({ ...input, amount: input.amount!, createdById: req.auth?.userId ?? null })
      .returning({ id: driverPayments.id });
    await audit(
      tx,
      { action: 'CREATE', entity: 'driver_payment', entityId: row!.id, after: input },
      req,
    );
  });
}

export async function deletePayment(id: string, req: Request): Promise<void> {
  await db.transaction(async (tx) => {
    const [before] = await tx
      .update(driverPayments)
      .set({ deletedAt: new Date() })
      .where(and(eq(driverPayments.id, id), isNull(driverPayments.deletedAt)))
      .returning();
    if (!before) throw notFound('Payment');
    await audit(tx, { action: 'DELETE', entity: 'driver_payment', entityId: id, before }, req);
  });
}
