import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowRightLeft, ExternalLink, LayoutGrid, Plus } from 'lucide-react';
import {
  ANY_TRANSITION_SOURCE,
  type WorkflowEdgeSides,
  type WorkflowSettings,
} from '@shared/workflow';
import { useTheme } from '../../contexts/ThemeContext';
import { useFillScrollParentHeight } from '../../hooks/useFillScrollParentHeight';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';
import { Button } from '../ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { TooltipProvider } from '../ui/tooltip';
import { AddTransitionDialog } from './AddTransitionDialog';
import { WorkflowInspector } from './WorkflowInspector';
import { workflowNodeTypes } from './WorkflowNodes';
import { TransitionConnectionLine, workflowEdgeTypes } from './TransitionEdge';
import { useWorkflowGraph } from './useWorkflowGraph';
import {
  CREATE_EDGE_ID,
  START_NODE_ID,
  appendTransition,
  buildTransition,
  canBeInitialStatus,
  deleteStatus,
  reconnectTransition,
  removeTransitions,
  setGlobalTransition,
  setInitialStatus,
  setTransitionSides,
  sidesFromHandles,
  setTransitionRequiresReason,
  toggleStatusArchived,
  updateTransitionLabel,
  type WorkflowFlowEdge,
  type WorkflowLayoutUpdate,
} from './workflowGraph';

export type { WorkflowLayoutUpdate } from './workflowGraph';

const DIAGRAM_MIN_HEIGHT = 380;
const COMPACT_MAX_WIDTH = 600;
const FIT_VIEW_OPTIONS = { padding: 0.14, maxZoom: 1.38 };
// Size of the grab area at each end of a connection, measured outward from the dot.
const RECONNECT_RADIUS = 14;

function ResponsiveFitView({
  containerRef,
  layoutTrigger,
  onCompactChange,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  layoutTrigger: number;
  onCompactChange: (compact: boolean) => void;
}) {
  const { fitView } = useReactFlow();

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    let frame = 0;
    let lastWidth = element.clientWidth;
    let lastHeight = element.clientHeight;
    onCompactChange(lastWidth > 0 && lastWidth < COMPACT_MAX_WIDTH);
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      const width = rect?.width ?? 0;
      const height = rect?.height ?? 0;
      if (
        (width > 0 && Math.abs(width - lastWidth) > 4) ||
        (height > 0 && Math.abs(height - lastHeight) > 4)
      ) {
        lastWidth = width;
        lastHeight = height;
        onCompactChange(width > 0 && width < COMPACT_MAX_WIDTH);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          void fitView({ ...FIT_VIEW_OPTIONS, duration: 0 });
        });
      }
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [containerRef, fitView, onCompactChange]);

  useEffect(() => {
    if (layoutTrigger === 0) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ ...FIT_VIEW_OPTIONS, duration: 200 });
    });
    return () => cancelAnimationFrame(frame);
  }, [layoutTrigger, fitView]);

  return null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"]'
    )
  );
}

interface WorkflowDiagramProps {
  workflow: WorkflowSettings;
  readOnly: boolean;
  onChange: (updater: (current: WorkflowSettings) => WorkflowSettings) => void;
  onLayoutChange: (update: WorkflowLayoutUpdate) => void;
  onAddStatus: () => void;
  onEditStatus: (index: number) => void;
  /**
   * Replaces the built-in delete confirmation, for example with one that shows how many
   * reports use the status. The diagram clears its selection after calling it.
   */
  onDeleteStatus?: (index: number) => void;
}

function WorkflowDiagramInner({
  workflow,
  readOnly,
  onChange,
  onLayoutChange,
  onAddStatus,
  onEditStatus,
  onDeleteStatus,
}: WorkflowDiagramProps) {
  const { resolvedTheme } = useTheme();
  const { screenToFlowPosition } = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const [fillHeightRef, canvasHeight] =
    useFillScrollParentHeight<HTMLDivElement>(DIAGRAM_MIN_HEIGHT);
  const [heightMeasured, setHeightMeasured] = useState(false);
  const setCanvasRef = useCallback(
    (element: HTMLDivElement | null) => {
      canvasContainerRef.current = element;
      fillHeightRef(element);
      if (element) setHeightMeasured(true);
    },
    [fillHeightRef]
  );
  const [isCompact, setIsCompact] = useState(false);
  const isCompactRef = useRef(false);
  const [layoutTrigger, setLayoutTrigger] = useState(0);
  const [selectedStatusId, setSelectedStatusId] = useState<string | null>(null);
  const [selectedTransitionId, setSelectedTransitionId] = useState<string | null>(null);
  const [addTransitionOpen, setAddTransitionOpen] = useState(false);
  const [addTransitionKey, setAddTransitionKey] = useState(0);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  const handleCompactChange = useCallback((next: boolean) => {
    if (isCompactRef.current === next) return;
    isCompactRef.current = next;
    setIsCompact(next);
    setLayoutTrigger((n) => n + 1);
  }, []);

  const selectStatus = useCallback((statusId: string | null) => {
    setSelectedTransitionId(null);
    setSelectedStatusId(statusId);
  }, []);

  const selectTransition = useCallback((transitionId: string | null) => {
    setSelectedStatusId(null);
    setSelectedTransitionId(transitionId);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedStatusId(null);
    setSelectedTransitionId(null);
  }, []);

  const getViewportCenter = useCallback(() => {
    const element = canvasContainerRef.current;
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
  }, [screenToFlowPosition]);

  const { nodes, edges, handleNodesChange, handleEdgesChange, autoArrange } = useWorkflowGraph({
    workflow,
    isCompact,
    selectedStatusId,
    selectedTransitionId,
    onLayoutChange,
    onSelectStatus: selectStatus,
    onSelectTransition: selectTransition,
    getViewportCenter,
  });

  const addTransition = useCallback(
    (from: string, to: string, label?: string, sides?: WorkflowEdgeSides) => {
      const transition = buildTransition(workflow, from, to, label, sides);
      if (!transition) return false;
      onChange((current) => appendTransition(current, transition));
      selectTransition(transition.id);
      return true;
    },
    [workflow, onChange, selectTransition]
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      if (connection.target === START_NODE_ID) return;

      const sides = sidesFromHandles(connection.sourceHandle, connection.targetHandle);

      if (connection.source === START_NODE_ID) {
        const target = workflow.statuses.find(
          (s) => s.id === connection.target && canBeInitialStatus(s)
        );
        if (!target) return;
        onChange((current) => setInitialStatus(current, target.id, sides));
        return;
      }

      // Dragging between two statuses that are already connected moves that connection
      // to the dots it was dragged between.
      const existing = workflow.transitions.find(
        (t) => t.from === connection.source && t.to === connection.target
      );
      if (existing) {
        if (sides) onChange((current) => setTransitionSides(current, existing.id, sides));
        selectTransition(existing.id);
        return;
      }

      addTransition(connection.source, connection.target, undefined, sides);
    },
    [workflow.statuses, workflow.transitions, onChange, addTransition, selectTransition]
  );

  // Runs when one end of an existing connection is dragged onto another dot.
  const handleReconnect = useCallback(
    (edge: WorkflowFlowEdge, connection: Connection) => {
      const sides = sidesFromHandles(connection.sourceHandle, connection.targetHandle);
      if (!sides || connection.target === START_NODE_ID) return;

      if (edge.id === CREATE_EDGE_ID) {
        if (connection.source !== START_NODE_ID) return;
        const target = workflow.statuses.find(
          (s) => s.id === connection.target && canBeInitialStatus(s)
        );
        if (!target) return;
        onChange((current) => setInitialStatus(current, target.id, sides));
        return;
      }

      if (connection.source === START_NODE_ID) return;
      const { source, target } = connection;
      const moved = reconnectTransition(workflow, edge.id, source, target, sides);
      if (!moved) return;
      onChange(
        (current) =>
          reconnectTransition(current, edge.id, source, target, sides)?.workflow ?? current
      );
      selectTransition(moved.transitionId);
    },
    [workflow, onChange, selectTransition]
  );

  const deleteTransition = useCallback(
    (transitionId: string) => {
      onChange((current) => removeTransitions(current, new Set([transitionId])));
      setSelectedTransitionId((current) => (current === transitionId ? null : current));
    },
    [onChange]
  );

  const requestDeleteStatus = useCallback(
    (statusId: string) => {
      const index = workflow.statuses.findIndex((s) => s.id === statusId);
      if (index < 0 || workflow.statuses.length <= 1) return;
      if (onDeleteStatus) {
        onDeleteStatus(index);
        clearSelection();
        return;
      }
      setPendingDeleteId(statusId);
    },
    [workflow.statuses, onDeleteStatus, clearSelection]
  );

  const confirmDeleteStatus = () => {
    const statusId = pendingDeleteId;
    setPendingDeleteId(null);
    if (!statusId) return;
    onChange((current) => deleteStatus(current, statusId));
    setSelectedStatusId((current) => (current === statusId ? null : current));
  };

  const handleAutoArrange = () => {
    autoArrange();
    setLayoutTrigger((n) => n + 1);
  };

  const selectionRef = useRef({ selectedStatusId, selectedTransitionId });
  selectionRef.current = { selectedStatusId, selectedTransitionId };
  const keyActionsRef = useRef({ clearSelection, deleteTransition, requestDeleteStatus });
  keyActionsRef.current = { clearSelection, deleteTransition, requestDeleteStatus };

  // Listens on the document so shortcuts also work right after clicking the canvas, where
  // focus can land on the body. Dialogs, including the compact inspector sheet, handle
  // their own keys.
  useEffect(() => {
    if (readOnly) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const { selectedStatusId: statusId, selectedTransitionId: transitionId } =
        selectionRef.current;
      if (!statusId && !transitionId) return;
      const target = event.target;
      const wrapper = wrapperRef.current;
      // A diagram on a hidden tab stays mounted but must not react to keys.
      if (!wrapper || wrapper.checkVisibility?.() === false) return;
      const insideDiagram =
        target === document.body || (target instanceof Node && wrapper.contains(target));
      if (!insideDiagram) return;
      if (
        target instanceof HTMLElement &&
        target.closest('[role="dialog"], [role="alertdialog"]')
      ) {
        return;
      }

      if (event.key === 'Escape') {
        keyActionsRef.current.clearSelection();
        return;
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && !isEditableTarget(target)) {
        event.preventDefault();
        if (transitionId) keyActionsRef.current.deleteTransition(transitionId);
        else if (statusId) keyActionsRef.current.requestDeleteStatus(statusId);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [readOnly]);

  const selectedStatusIndex = selectedStatusId
    ? workflow.statuses.findIndex((s) => s.id === selectedStatusId)
    : -1;
  const selectedStatus = selectedStatusIndex >= 0 ? workflow.statuses[selectedStatusIndex]! : null;
  const selectedTransition = selectedTransitionId
    ? (workflow.transitions.find((t) => t.id === selectedTransitionId) ?? null)
    : null;
  const pendingDeleteStatus = pendingDeleteId
    ? workflow.statuses.find((s) => s.id === pendingDeleteId)
    : undefined;

  const openAddTransition = () => {
    setAddTransitionKey((n) => n + 1);
    setAddTransitionOpen(true);
  };

  return (
    <Card ref={wrapperRef} className="overflow-hidden">
      <CardHeader className="flex-row flex-wrap items-start gap-x-4 gap-y-3 space-y-0">
        <div className="min-w-0 grow basis-64">
          <CardTitle role="heading" aria-level={3} className="leading-8">
            Workflow Editor
          </CardTitle>
          <CardDescription className="flex flex-wrap items-baseline gap-x-2">
            <span>Set how reports move between statuses.</span>
            <a
              href="https://docs.bugpin.io/configuration/workflow"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              Workflow guide
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          </CardDescription>
        </div>
        <div inert={readOnly} className="ml-auto flex flex-wrap justify-end gap-2 inert:opacity-70">
          <Button type="button" variant="outline" size="sm" onClick={handleAutoArrange}>
            <LayoutGrid className="mr-1.5 size-3.5" />
            Auto-arrange
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={openAddTransition}>
            <ArrowRightLeft className="mr-1.5 size-3.5" />
            Add Transition
          </Button>
          <Button type="button" size="sm" onClick={onAddStatus}>
            <Plus className="mr-1.5 size-4" />
            Add Status
          </Button>
        </div>
      </CardHeader>

      <div
        ref={setCanvasRef}
        inert={readOnly}
        data-fill-viewport-height=""
        className="relative w-full overflow-hidden border-t bg-muted/20 inert:opacity-70"
        style={{ height: canvasHeight ?? 480 }}
        data-testid="workflow-diagram-canvas"
      >
        {heightMeasured && (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={workflowNodeTypes}
            edgeTypes={workflowEdgeTypes}
            colorMode={resolvedTheme}
            proOptions={{ hideAttribution: true }}
            connectionMode={ConnectionMode.Loose}
            connectionLineComponent={TransitionConnectionLine}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onReconnect={handleReconnect}
            onReconnectStart={() => setReconnecting(true)}
            onReconnectEnd={() => setReconnecting(false)}
            reconnectRadius={RECONNECT_RADIUS}
            // An open hand over a connection end that can be picked up, a closed hand on
            // everything while it is carried. React Flow's own cursor rules are unlayered,
            // so these utilities need to be important to win. The grab areas are matched
            // by a class fragment because Tailwind turns underscores into spaces.
            className={
              reconnecting ? '[&_*]:!cursor-grabbing' : '[&_[class*=edgeupdater]]:!cursor-grab'
            }
            onPaneClick={clearSelection}
            // Moving a status is not a selection: only a click opens its settings.
            selectNodesOnDrag={false}
            deleteKeyCode={null}
            fitView
            fitViewOptions={FIT_VIEW_OPTIONS}
            minZoom={0.35}
            maxZoom={1.6}
          >
            <ResponsiveFitView
              containerRef={canvasContainerRef}
              layoutTrigger={layoutTrigger}
              onCompactChange={handleCompactChange}
            />
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
            <Controls
              position="top-left"
              showInteractive={false}
              fitViewOptions={FIT_VIEW_OPTIONS}
            />
          </ReactFlow>
        )}

        <WorkflowInspector
          workflow={workflow}
          status={selectedTransition ? null : selectedStatus}
          transition={selectedTransition}
          compact={isCompact}
          onClose={clearSelection}
          onSelectTransition={selectTransition}
          onDeleteTransition={deleteTransition}
          onLabelChange={(transitionId, label) =>
            onChange((current) => updateTransitionLabel(current, transitionId, label))
          }
          onRequiresReasonChange={(transitionId, requiresReason) =>
            onChange((current) =>
              setTransitionRequiresReason(current, transitionId, requiresReason)
            )
          }
          onSetInitial={(statusId) => onChange((current) => setInitialStatus(current, statusId))}
          onEditStatus={() => {
            if (selectedStatusIndex >= 0) onEditStatus(selectedStatusIndex);
          }}
          onToggleArchive={(statusId) =>
            onChange((current) => toggleStatusArchived(current, statusId))
          }
          onDeleteStatus={requestDeleteStatus}
          onToggleGlobal={(statusId, enabled) => {
            onChange((current) => setGlobalTransition(current, statusId, enabled));
            if (!enabled) {
              const existing = workflow.transitions.find(
                (t) => t.from === ANY_TRANSITION_SOURCE && t.to === statusId
              );
              if (existing) {
                setSelectedTransitionId((current) => (current === existing.id ? null : current));
              }
            }
          }}
          onConnect={(from, to) => addTransition(from, to)}
        />
      </div>

      <AddTransitionDialog
        key={addTransitionKey}
        open={addTransitionOpen}
        onOpenChange={setAddTransitionOpen}
        workflow={workflow}
        initialFrom={
          selectedStatus && !selectedStatus.archived ? selectedStatus.id : ANY_TRANSITION_SOURCE
        }
        onSubmit={(from, to, label) => {
          if (addTransition(from, to, label)) setAddTransitionOpen(false);
        }}
      />

      <AlertDialog
        open={Boolean(pendingDeleteStatus)}
        onOpenChange={(open) => !open && setPendingDeleteId(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDeleteStatus?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              This also removes its transitions. The change applies when you save the workflow.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteStatus}>Delete Status</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function WorkflowDiagram(props: WorkflowDiagramProps) {
  return (
    <ReactFlowProvider>
      <TooltipProvider delayDuration={200}>
        <WorkflowDiagramInner {...props} />
      </TooltipProvider>
    </ReactFlowProvider>
  );
}
