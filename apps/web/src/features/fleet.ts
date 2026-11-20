import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AssignmentInput,
  AssignmentRow,
  DriverInput,
  DriverPaymentInput,
  DriverPaymentRow,
  DriverRow,
  FleetDocType,
  FleetDocumentRow,
  VehicleInput,
  VehicleRow,
} from '@gs/shared';
import { api } from '../lib/api';
import { queryKeys } from '../lib/queryKeys';

/** Drivers & trucks (the customs broker's): one cache key, refreshed together. */
const KEY = ['fleet'] as const;

export const useDrivers = () =>
  useQuery({ queryKey: [...KEY, 'drivers'], queryFn: () => api<DriverRow[]>('/fleet/drivers') });
export const useVehicles = () =>
  useQuery({ queryKey: [...KEY, 'vehicles'], queryFn: () => api<VehicleRow[]>('/fleet/vehicles') });
export const useAssignments = (from: string, to: string) =>
  useQuery({
    queryKey: [...KEY, 'assignments', from, to],
    queryFn: () => api<AssignmentRow[]>('/fleet/assignments', { query: { from, to } }),
  });
export const usePayments = (driverId?: string) =>
  useQuery({
    queryKey: [...KEY, 'payments', driverId ?? ''],
    queryFn: () => api<DriverPaymentRow[]>('/fleet/payments', { query: { driverId } }),
  });
export const useFleetDocs = (owner: { driverId?: string; vehicleId?: string }) =>
  useQuery({
    queryKey: [...KEY, 'docs', owner.driverId ?? '', owner.vehicleId ?? ''],
    queryFn: () => api<FleetDocumentRow[]>('/fleet/documents', { query: owner }),
    enabled: !!(owner.driverId || owner.vehicleId),
  });

function useFleetMutation<V, R = unknown>(fn: (v: V) => Promise<R>, alsoSealPlans = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: KEY }),
        alsoSealPlans && qc.invalidateQueries({ queryKey: queryKeys.sealPlans }),
      ]),
  });
}

export const useSaveDriver = () =>
  useFleetMutation(({ id, body }: { id?: string | undefined; body: DriverInput }) =>
    id
      ? api<DriverRow>(`/fleet/drivers/${id}`, { method: 'PUT', json: body })
      : api<DriverRow>('/fleet/drivers', { method: 'POST', json: body }),
  );
export const useDeleteDriver = () =>
  useFleetMutation((id: string) => api(`/fleet/drivers/${id}`, { method: 'DELETE' }), true);

export const useSaveVehicle = () =>
  useFleetMutation(({ id, body }: { id?: string | undefined; body: VehicleInput }) =>
    id
      ? api<VehicleRow>(`/fleet/vehicles/${id}`, { method: 'PUT', json: body })
      : api<VehicleRow>('/fleet/vehicles', { method: 'POST', json: body }),
  );
export const useDeleteVehicle = () =>
  useFleetMutation((id: string) => api(`/fleet/vehicles/${id}`, { method: 'DELETE' }), true);

export const useAssign = () =>
  useFleetMutation(
    (body: AssignmentInput) => api('/fleet/assignments', { method: 'PUT', json: body }),
    true,
  );

export const useAddPayment = () =>
  useFleetMutation((body: DriverPaymentInput) =>
    api('/fleet/payments', { method: 'POST', json: body }),
  );
export const useDeletePayment = () =>
  useFleetMutation((id: string) => api(`/fleet/payments/${id}`, { method: 'DELETE' }));

export const useUploadFleetDoc = () =>
  useFleetMutation(
    (v: {
      file: File;
      driverId?: string;
      vehicleId?: string;
      docType: FleetDocType;
      title: string;
      expiryDate: string;
    }) => {
      const fd = new FormData();
      fd.append('file', v.file);
      fd.append('docType', v.docType);
      if (v.title) fd.append('title', v.title);
      if (v.expiryDate) fd.append('expiryDate', v.expiryDate);
      if (v.driverId) fd.append('driverId', v.driverId);
      if (v.vehicleId) fd.append('vehicleId', v.vehicleId);
      return api<FleetDocumentRow>('/fleet/documents', { method: 'POST', body: fd });
    },
  );
export const useDeleteFleetDoc = () =>
  useFleetMutation((id: string) => api(`/fleet/documents/${id}`, { method: 'DELETE' }));
