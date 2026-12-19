import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';

export function useFeedbackCount(projectId?: string, enabled = true) {
  return useQuery({
    queryKey: ['feedback', 'count', projectId],
    enabled,
    queryFn: async () =>
      (
        await api.get<{ count: number }>('/reports/feedback/count', {
          params: { projectId },
        })
      ).data.count,
    refetchInterval: 60_000,
  });
}

export function useFeedbackReview() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: { ids: string[]; reviewed: boolean }) =>
      (await api.post<{ changed: number }>('/reports/feedback/review', body)).data.changed,
    onSuccess: () => {
      for (const key of ['feedback', 'report', 'reports', 'report-history', 'dashboard'])
        void client.invalidateQueries({ queryKey: [key] });
    },
  });
}
