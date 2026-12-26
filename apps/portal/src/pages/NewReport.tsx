import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Send } from 'lucide-react';
import type { PortalProject, PortalReportDetail } from '@shared/portal-types';
import { StarRating } from '@shared-ui/components/StarRating';
import type { Rating } from '@shared/ratings';
import { Button } from '@shared-ui/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@shared-ui/components/ui/card';
import { Input } from '@shared-ui/components/ui/input';
import { Label } from '@shared-ui/components/ui/label';
import { Textarea } from '@shared-ui/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@shared-ui/components/ui/select';
import { useProjects } from '../hooks/useProjects';
import { useI18n } from '../i18n/I18nProvider';
import { errorKey } from '../i18n/error-key';
import { portalFetch, PortalApiError } from '../api/client';
import { isPrivatePortalQuery } from '../api/private-query';
import { FilePicker } from '../components/FilePicker';
import { QueryState } from '../components/QueryState';

const ProjectPicker = memo(function ProjectPicker({
  projects,
  value,
  disabled,
  onChange,
}: {
  projects: PortalProject[];
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <Label htmlFor="project">{t('project')}</Label>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger id="project">
          <SelectValue placeholder={t('project')} />
        </SelectTrigger>
        <SelectContent>
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              {project.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
});

export function NewReport() {
  const { t } = useI18n();
  const projects = useProjects();
  const [search] = useSearchParams();
  const [projectId, setProjectId] = useState(search.get('projectId') ?? '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const allowed = useMemo(
    () => projects.data?.filter((project) => project.allowNewReports) ?? [],
    [projects.data]
  );
  const project = useMemo(
    () => (projectId ? allowed.find((value) => value.id === projectId) : allowed[0]),
    [allowed, projectId]
  );
  const [categoryId, setCategoryId] = useState('');
  const [rating, setRating] = useState<Rating>();
  const [priority, setPriority] = useState('');
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const category = categoryId
    ? project?.categories?.find((item) => item.id === categoryId)
    : project?.categories?.[0];
  const fields = category?.fields;
  const canSubmit =
    (!categoryId || !!category) &&
    (fields?.title === 'hidden' ||
      (fields?.title === 'optional' && !title.trim()) ||
      title.trim().length >= 4) &&
    (fields?.rating !== 'required' || !!rating) &&
    (fields?.description !== 'required' || !!description.trim()) &&
    (fields?.priority !== 'required' || !!priority) &&
    (fields?.media !== 'required' || files.length > 0);
  const resetCategory = useCallback((id: string) => {
    setCategoryId(id);
    setPriority('');
    setRating(undefined);
    setFiles([]);
    setSubmissionId(crypto.randomUUID());
  }, []);
  const changeProject = useCallback(
    (id: string) => {
      setProjectId(id);
      resetCategory('');
    },
    [resetCategory]
  );
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!projectId && project) setProjectId(project.id);
  }, [projectId, project]);
  const client = useQueryClient();
  const navigate = useNavigate();
  const mutation = useMutation({
    mutationFn: async () => {
      if (!project) throw new PortalApiError(403, 'SUBMISSION_DISABLED');
      const form = new FormData();
      form.set('projectId', project.id);
      form.set('submissionId', submissionId);
      if (category) form.set('categoryId', category.id);
      if (fields?.title !== 'hidden' && title.trim()) form.set('title', title.trim());
      if (fields?.description !== 'hidden' && description.trim())
        form.set('description', description);
      if (fields?.rating !== 'hidden' && rating) form.set('rating', String(rating));
      if (fields?.priority !== 'hidden' && priority) form.set('priority', priority);
      if (fields?.media !== 'hidden') files.forEach((file) => form.append('files[]', file));
      return portalFetch<{ report: PortalReportDetail }>('/reports', {
        method: 'POST',
        body: form,
      });
    },
    onSuccess: async ({ report }) => {
      await client.invalidateQueries({ predicate: isPrivatePortalQuery });
      if (mounted.current) navigate(`/reports/${encodeURIComponent(report.id)}`);
    },
    onError: () => {
      void projects.refetch();
    },
  });
  if (projects.isPending) return <QueryState loading />;
  if (projects.isError) return <QueryState retry={() => void projects.refetch()} />;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (project && !mutation.isPending && canSubmit) mutation.mutate();
  }
  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl space-y-5">
      <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
        <Link to="/reports">
          <ArrowLeft />
          {t('myReports')}
        </Link>
      </Button>
      <Card>
        <CardHeader>
          <CardTitle>
            <h1 className="text-xl">{t('newReport')}</h1>
          </CardTitle>
          <CardDescription>{t('newReportHint')}</CardDescription>
        </CardHeader>
        {!allowed.length ? (
          <CardContent>
            <p>{t('noSubmissionProjects')}</p>
          </CardContent>
        ) : (
          <form onSubmit={submit}>
            <CardContent className="space-y-5">
              <ProjectPicker
                projects={allowed}
                value={project?.id ?? ''}
                disabled={mutation.isPending}
                onChange={changeProject}
              />
              {!!project?.categories?.length && (
                <div className="space-y-2">
                  <Label htmlFor="report-category">{t('category')}</Label>
                  <Select
                    value={category?.id ?? ''}
                    disabled={mutation.isPending}
                    onValueChange={resetCategory}
                  >
                    <SelectTrigger id="report-category">
                      <SelectValue placeholder={t('category')} />
                    </SelectTrigger>
                    <SelectContent>
                      {project.categories.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {category?.description && (
                    <p className="text-sm text-muted-foreground">{category.description}</p>
                  )}
                </div>
              )}
              {fields && fields.rating !== 'hidden' && (
                <StarRating
                  value={rating}
                  onChange={setRating}
                  required={fields.rating === 'required'}
                  label={t('rating')}
                  clearLabel={t('clearRating')}
                  starLabel={(score) => t('scoreLabel', { score })}
                  disabled={mutation.isPending}
                />
              )}
              {fields && fields.priority !== 'hidden' && (
                <div className="space-y-2">
                  <Label htmlFor="report-priority">
                    {t('priority')}
                    {fields.priority === 'required' && ' *'}
                  </Label>
                  <Select
                    value={priority || 'none'}
                    disabled={mutation.isPending}
                    onValueChange={(id) => setPriority(id === 'none' ? '' : id)}
                  >
                    <SelectTrigger id="report-priority">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">—</SelectItem>
                      {project?.priorities?.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {fields?.title !== 'hidden' && (
                <div className="space-y-2">
                  <Label htmlFor="report-title">{t('title')}</Label>
                  <Input
                    id="report-title"
                    value={title}
                    minLength={4}
                    maxLength={500}
                    required={fields?.title !== 'optional'}
                    disabled={mutation.isPending || !project}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </div>
              )}
              {fields?.description !== 'hidden' && (
                <div className="space-y-2">
                  <Label htmlFor="report-description">{t('description')}</Label>
                  <Textarea
                    id="report-description"
                    className="min-h-32"
                    value={description}
                    required={fields?.description === 'required'}
                    maxLength={10000}
                    disabled={mutation.isPending || !project}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </div>
              )}
              {fields?.media === 'required' && (
                <p className="text-sm">
                  {t('media')} · {t('required')}
                </p>
              )}
              {fields?.media !== 'hidden' && (
                <FilePicker
                  files={files}
                  onChange={setFiles}
                  project={project}
                  disabled={mutation.isPending}
                />
              )}
              {mutation.isError && (
                <p role="alert" className="text-destructive">
                  {t(errorKey(mutation.error))}
                </p>
              )}
            </CardContent>
            <CardFooter className="flex-wrap justify-end gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => navigate('/reports')}
              >
                {t('cancel')}
              </Button>
              <Button disabled={mutation.isPending || !project || !canSubmit}>
                {!mutation.isPending && <Send />}
                {t(mutation.isPending ? 'loading' : 'submit')}
              </Button>
            </CardFooter>
          </form>
        )}
      </Card>
    </div>
  );
}
