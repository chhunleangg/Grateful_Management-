import {
  pgTable,
  text,
  uuid,
  date,
  bigint,
  index,
  check,
  uniqueIndex,
  timestamp,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { id, timestamps, softDelete, money } from './_common';
import { users } from './auth';

/**
 * Drivers & trucks: the customs broker's own list (permission drivers:*). A seal plan's
 * container is assigned a driver and a vehicle, with the trip's cost; payments to a driver
 * settle those costs.
 */
export const vehicles = pgTable(
  'vehicles',
  {
    id: id(),
    plateNo: text('plate_no').notNull(),
    /** TRUCK, TRAILER, VAN, CAR, OTHER. */
    kind: text('kind').notNull().default('TRUCK'),
    makeModel: text('make_model'),
    /** The truck's owner or trucking company. */
    owner: text('owner'),
    capacity: text('capacity'),
    registrationExpiry: date('registration_expiry'),
    insuranceExpiry: date('insurance_expiry'),
    inspectionExpiry: date('inspection_expiry'),
    /** ACTIVE or INACTIVE. */
    status: text('status').notNull().default('ACTIVE'),
    note: text('note'),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    uniqueIndex('vehicles_plate_unique')
      .on(sql`upper(${t.plateNo})`)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

export const drivers = pgTable(
  'drivers',
  {
    id: id(),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    phone2: text('phone2'),
    idCardNo: text('id_card_no'),
    licenceNo: text('licence_no'),
    licenceClass: text('licence_class'),
    licenceExpiry: date('licence_expiry'),
    /** The trucking company the driver works for, if any. */
    company: text('company'),
    /** The truck the driver usually drives (pre-filled when assigning). */
    defaultVehicleId: uuid('default_vehicle_id').references(() => vehicles.id, {
      onDelete: 'set null',
    }),
    /** ACTIVE or INACTIVE. */
    status: text('status').notNull().default('ACTIVE'),
    note: text('note'),
    ...timestamps,
    ...softDelete,
  },
  (t) => [index('drivers_name_idx').on(t.fullName)],
);

/** A driver's or a vehicle's file: ID card, licence, photo, registration, insurance… */
export const fleetDocuments = pgTable(
  'fleet_documents',
  {
    id: id(),
    driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'cascade' }),
    /** ID_CARD, LICENCE, PHOTO, CONTRACT, REGISTRATION, INSURANCE, INSPECTION, OTHER. */
    docType: text('doc_type').notNull().default('OTHER'),
    title: text('title').notNull(),
    originalName: text('original_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    storageKey: text('storage_key').notNull().unique(),
    sha256: text('sha256').notNull(),
    expiryDate: date('expiry_date'),
    uploadedById: uuid('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    ...softDelete,
  },
  (t) => [
    index('fleet_documents_driver_idx').on(t.driverId),
    index('fleet_documents_vehicle_idx').on(t.vehicleId),
    check('fleet_documents_owner', sql`(driver_id IS NULL) <> (vehicle_id IS NULL)`),
  ],
);

/** Money paid to a driver against their trips' costs. */
export const driverPayments = pgTable(
  'driver_payments',
  {
    id: id(),
    driverId: uuid('driver_id')
      .notNull()
      .references(() => drivers.id, { onDelete: 'restrict' }),
    paidOn: date('paid_on').notNull(),
    amount: money('amount').notNull(),
    /** CASH, BANK, ABA, WING, OTHER. */
    method: text('method').notNull().default('CASH'),
    reference: text('reference'),
    note: text('note'),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
    ...softDelete,
  },
  (t) => [
    index('driver_payments_driver_idx').on(t.driverId),
    check('driver_payments_positive', sql`amount > 0`),
  ],
);
