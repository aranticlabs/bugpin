import { useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Check } from 'lucide-react';
import { ScrollArea } from '../ui/scroll-area';
import { Button } from '../ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible';

interface VariablesReferenceProps {
  variables: string[];
  defaultOpen?: boolean;
}

const variableDescriptions: Record<string, string> = {
  'app.name': 'Application name (e.g., BugPin)',
  'app.url': 'Application URL',
  'project.name': 'Name of the project',
  'report.title': 'Title of the bug report',
  'report.description': 'Description of the bug report',
  'project.contextDisplay': 'block, or none when the project is named like the application',
  'report.status': "ID of the current status in the project's workflow",
  'report.statusFormatted': 'Label of the current status (e.g., "In Progress")',
  'report.statusMark': 'Current status as workflow icon and label',
  'report.priority': "ID of the priority in the project's priority list",
  'report.priorityFormatted': 'Label of the priority (e.g., "High")',
  'report.priorityMark': 'Priority as workflow icon and label',
  'report.url': 'URL to view the report in the admin',
  'report.pageUrl': 'URL of the page where the bug was reported',
  'report.createdAt': 'When the report was created',
  oldStatus: 'Previous status (for status change emails)',
  oldStatusFormatted: 'Human-readable previous status',
  oldStatusMark: 'Previous status as workflow icon and label',
  newStatus: 'New status (for status change emails)',
  newStatusFormatted: 'Human-readable new status',
  newStatusMark: 'New status as workflow icon and label',
  oldPriority: 'Previous priority (for priority change emails)',
  oldPriorityFormatted: 'Human-readable previous priority',
  oldPriorityMark: 'Previous priority as workflow icon and label',
  newPriority: 'New priority (for priority change emails)',
  newPriorityFormatted: 'Human-readable new priority',
  newPriorityMark: 'New priority as workflow icon and label',
  'assignee.name': 'Name of the assigned user',
  'assignee.email': 'Email of the assigned user',
  'inviter.name': 'Name of the person sending the invitation',
  'invite.url': 'URL to accept the invitation',
  'invite.expiresInDays': 'Days until the invitation expires',
  message: 'Text of the message',
  messageFiles: 'Names of the attached files, one row each with an icon',
  messageFilesDisplay: 'block when files are attached, otherwise none',
  messageFilesHint: 'Where the reporter finds the attached files',
};

const CONTENT_CLASSES: [name: string, description: string][] = [
  ['title', 'Centered headline (h1) with an optional context line'],
  ['subject', 'Report title'],
  ['lead', 'Intro paragraph'],
  ['change', 'Old and new status or priority, with "arrow" between them'],
  ['meta', 'Box of detail rows'],
  ['meta-row', 'One detail row, a table with a "label" cell and a value cell'],
  ['message', 'Message box'],
  ['files', 'File rows below the message'],
  ['actions', 'Paragraph around the button'],
  ['button', 'Call to action link'],
  ['note', 'Small muted text'],
  ['url', 'Link colored text that may wrap anywhere'],
];

export function VariablesReference({ variables, defaultOpen = false }: VariablesReferenceProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [copiedVariable, setCopiedVariable] = useState<string | null>(null);

  const copyToClipboard = async (variable: string) => {
    try {
      await navigator.clipboard.writeText(`{{${variable}}}`);
      setCopiedVariable(variable);
      setTimeout(() => setCopiedVariable(null), 2000);
    } catch {
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = `{{${variable}}}`;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setCopiedVariable(variable);
      setTimeout(() => setCopiedVariable(null), 2000);
    }
  };

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger asChild>
        <Button variant="outline" className="w-full justify-between" size="sm">
          <span>Available Variables ({variables.length})</span>
          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        <ScrollArea className="border rounded-lg max-h-64" contentClassName="divide-y">
          {variables.map((variable) => (
            <div
              key={variable}
              className="flex items-start justify-between gap-2 p-2 hover:bg-primary-tint transition-colors"
            >
              <div className="flex-1 min-w-0">
                <code className="text-xs font-mono bg-muted px-1.5 py-0.5 rounded">
                  {`{{${variable}}}`}
                </code>
                {variableDescriptions[variable] && (
                  <p className="text-xs text-muted-foreground mt-1">
                    {variableDescriptions[variable]}
                  </p>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 shrink-0"
                onClick={() => copyToClipboard(variable)}
              >
                {copiedVariable === variable ? (
                  <Check className="h-3 w-3 text-success" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </Button>
            </div>
          ))}
          <div className="p-2">
            <p className="text-xs font-medium">Content classes</p>
            <p className="text-xs text-muted-foreground mt-1">
              The template is the content of the email. The logo, the card and the footer are added
              around it.
            </p>
          </div>
          {CONTENT_CLASSES.map(([name, description]) => (
            <div key={name} className="p-2">
              <code className="text-xs font-mono bg-muted px-1.5 py-0.5 rounded">{name}</code>
              <p className="text-xs text-muted-foreground mt-1">{description}</p>
            </div>
          ))}
        </ScrollArea>
      </CollapsibleContent>
    </Collapsible>
  );
}
