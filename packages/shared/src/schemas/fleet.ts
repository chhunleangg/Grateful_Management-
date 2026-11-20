import { z } from 'zod';
import { decimal, optDate, optText, optUuid } from './fields';
import { containerNo } from './shipments';

/** Drivers & trucks (the customs broker's list, permission drivers:*). */
export const FLEET_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type FleetStatus = (typeof FLEET_STATUSES)[number];

export const VEHICLE_KINDS = ['TRUCK', 'TRAILER', 'VAN', 'CAR', 'OTHER'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];
export const VEHICLE_KIND_LABEL: Record<VehicleKind, string> = {
  TRUCK: 'Truck',
  TRAILER: 'Trailer',
  VAN: 'Van',
  CAR: 'Car',
  OTHER: 'Other',
};

export const FLEET_DOC_TYPES = [
  'ID_CARD',
  'LICENCE',
  'PHOTO',
  'CONTRACT',
  'REGISTRATION',
  'INSURANCE',
  'INSPECTION',
  'OTHER',
] as const;
export type FleetDocType = (typeof FLEET_DOC_TYPES)[number];
export const FLEET_DOC_LABEL: Record<FleetDocType, string> = {
  ID_CARD: 'ID card',
  LICENCE: 'Driving licence',
  PHOTO: 'Photo',
  CONTRACT: 'Contract',
  REGISTRATION: 'Registration card',
  INSURANCE: 'Insurance',
  INSPECTION: 'Technical inspection',
  OTHER: 'Other',
};
/** Which document types belong to a driver and which to a vehicle. */
export const DRIVER_DOC_TYPES: FleetDocType[] = [
  'ID_CARD',
  'LICENCE',
  'PHOTO',
  'CONTRACT',
  'OTHER',
];
export const VEHICLE_DOC_TYPES: FleetDocType[] = [
  'REGISTRATION',
  'INSURANCE',
  'INSPECTION',
  'PHOTO',
  'OTHER',
];

export const PAYMENT_METHODS_FLEET = ['CASH', 'BANK', 'ABA', 'WING', 'OTHER'] as const;
export type FleetPaymentMethod = (typeof PAYMENT_METHODS_FLEET)[number];

export const driverInputSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter the driver’s name').max(120),
  phone: optText(40),
  phone2: optText(40),
  idCardNo: optText(40),
  licenceNo: optText(40),
  licenceClass: optText(20),
  licenceExpiry: optDate,
  company: optText(120),
  defaultVehicleId: optUuid,
  status: z.enum(FLEET_STATUSES).default('ACTIVE'),
  note: optText(1000),
});
export type DriverInput = z.input<typeof driverInputSchema>;
export type DriverValues = z.output<typeof driverInputSchema>;

export const vehicleInputSchema = z.object({
  plateNo: z
    .string()
    .trim()
    .min(2, 'Enter the plate no.')
    .max(30)
    .transform((v) => v.toUpperCase()),
  kind: z.enum(VEHICLE_KINDS).default('TRUCK'),
  makeModel: optText(80),
  owner: optText(120),
  capacity: optText(40),
  registrationExpiry: optDate,
  insuranceExpiry: optDate,
  inspectionExpiry: optDate,
  status: z.enum(FLEET_STATUSES).default('ACTIVE'),
  note: optText(1000),
});
export type VehicleInput = z.input<typeof vehicleInputSchema>;
export type VehicleValues = z.output<typeof vehicleInputSchema>;

export const driverPaymentInputSchema = z.object({
  driverId: z.string().uuid('Choose the driver'),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  amount: decimal(2, { min: 0.01, allowEmpty: false }),
  method: z.enum(PAYMENT_METHODS_FLEET).default('CASH'),
  reference: optText(80),
  note: optText(500),
});
export type DriverPaymentInput = z.input<typeof driverPaymentInputSchema>;
export type DriverPaymentValues = z.output<typeof driverPaymentInputSchema>;

/** Assign a driver and truck to a container (a shipment's, or a blank plan by id). */
export const assignmentInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    shipmentId: z.string().uuid().optional(),
    containerNo: containerNo.optional(),
    driverId: optUuid,
    vehicleId: optUuid,
    tripCost: decimal(2, { min: 0 }),
  })
  .refine((v) => !!v.id || (!!v.shipmentId && !!v.containerNo), {
    message: 'Give the plan id, or the shipment and container no.',
  });
export type AssignmentInput = z.input<typeof assignmentInputSchema>;
export type AssignmentValues = z.output<typeof assignmentInputSchema>;

export const assignmentQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export interface FleetDocumentRow {
  id: string;
  driverId: string | null;
  vehicleId: string | null;
  docType: FleetDocType;
  title: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  expiryDate: string | null;
  uploadedBy: string | null;
  createdAt: string;
}

export interface DriverRow {
  id: string;
  fullName: string;
  phone: string | null;
  phone2: string | null;
  idCardNo: string | null;
  licenceNo: string | null;
  licenceClass: string | null;
  licenceExpiry: string | null;
  company: string | null;
  defaultVehicleId: string | null;
  defaultPlateNo: string | null;
  status: FleetStatus;
  note: string | null;
  /** Trips (assigned containers), their cost, what was paid, and what is still owed. */
  trips: number;
  tripCost: string;
  paid: string;
  balance: string;
  /** Documents on file; the soonest document or licence expiry. */
  docCount: number;
  nextExpiry: string | null;
}

export interface VehicleRow {
  id: string;
  plateNo: string;
  kind: VehicleKind;
  makeModel: string | null;
  owner: string | null;
  capacity: string | null;
  registrationExpiry: string | null;
  insuranceExpiry: string | null;
  inspectionExpiry: string | null;
  status: FleetStatus;
  note: string | null;
  trips: number;
  docCount: number;
  nextExpiry: string | null;
}

export interface DriverPaymentRow {
  id: string;
  driverId: string;
  driverName: string;
  paidOn: string;
  amount: string;
  method: FleetPaymentMethod;
  reference: string | null;
  note: string | null;
  createdBy: string | null;
}

/** A container to drive: its seal plan with the assigned driver, truck and trip cost. */
export interface AssignmentRow {
  planId: string | null;
  shipmentId: string | null;
  shipmentReference: string | null;
  containerNo: string;
  size: string | null;
  clientCode: string;
  clientName: string;
  bookingNo: string | null;
  vesselName: string | null;
  portName: string | null;
  deliverTo: string | null;
  depot: string | null;
  etd: string | null;
  loadingDate: string | null;
  driverId: string | null;
  driverName: string | null;
  driverPhone: string | null;
  vehicleId: string | null;
  plateNo: string | null;
  tripCost: string | null;
  sealVerifiedAt: string | null;
}
