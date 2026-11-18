import type { AttachmentList } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api/endpoints';
import { useScope } from '../reservations/queries';

/**
 * The files of one reservation (block B30; FEAT-005). While a file waits for
 * its malware scan the list is polled every few seconds, so it turns
 * viewable (or blocked) without a reload.
 */
export function useAttachments(reservationId: string, enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: attachmentKeys.list(scope.locationId, reservationId),
    queryFn: () => api.attachments(scope, reservationId),
    enabled,
    refetchInterval: (query) =>
      (query.state.data as AttachmentList | undefined)?.items.some((a) => a.scanStatus === 'quarantined')
        ? 3_000
        : false,
  });
}

export const attachmentKeys = {
  list: (locationId: string, reservationId: string) => ['attachments', locationId, reservationId] as const,
};

export function useUploadAttachment(reservationId: string) {
  const scope = useScope();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ file, filename }: { file: Blob; filename?: string }) =>
      api.uploadAttachment(scope, reservationId, file, filename),
    onSettled: () => client.invalidateQueries({ queryKey: attachmentKeys.list(scope.locationId, reservationId) }),
  });
}

export function useDeleteAttachment(reservationId: string) {
  const scope = useScope();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (attachmentId: string) => api.deleteAttachment(scope, attachmentId),
    onSettled: () => client.invalidateQueries({ queryKey: attachmentKeys.list(scope.locationId, reservationId) }),
  });
}

/** A fresh 5-minute link each time a file is opened (each opening is audited as a view). */
export function useAttachmentLink() {
  const scope = useScope();
  return useMutation({ mutationFn: (attachmentId: string) => api.attachmentLink(scope, attachmentId) });
}
