import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';
import { Position, ReactFlowProvider } from 'reactflow';
import { SCXMLTransitionEdge, type SCXMLTransitionEdgeData } from './scxml-transition-edge';

const WAYPOINTS = [
  { x: 150, y: 80 },
  { x: 250, y: 120 },
];

const renderEdge = (data: SCXMLTransitionEdgeData, selected = true) =>
  render(
    <ReactFlowProvider>
      <svg>
        <SCXMLTransitionEdge
          {...({
            id: 'A-B-idx0',
            source: 'A',
            target: 'B',
            sourceX: 100,
            sourceY: 50,
            targetX: 300,
            targetY: 150,
            sourcePosition: Position.Right,
            targetPosition: Position.Left,
            selected,
            data,
          } as any)}
        />
      </svg>
    </ReactFlowProvider>
  );

/** Each waypoint handle draws two circles (hit area + visible dot); nothing else in the edge does. */
const handleCount = (container: HTMLElement) => container.querySelectorAll('circle').length / 2;

/** The visible edge path drawn by React Flow's BaseEdge. */
const edgePath = (container: HTMLElement) =>
  container.querySelector('path.react-flow__edge-path')?.getAttribute('d');

describe('SCXMLTransitionEdge waypoint handles', () => {
  afterEach(() => cleanup());

  it('shows a handle per waypoint on a selected edge that can be edited', () => {
    const { container } = renderEdge({ waypoints: WAYPOINTS, onWaypointDrag: () => {} });
    expect(handleCount(container)).toBe(WAYPOINTS.length);
  });

  it('shows no handles without waypoint callbacks (the read-only viewer)', () => {
    const { container } = renderEdge({ waypoints: WAYPOINTS });
    expect(handleCount(container)).toBe(0);
  });

  it('shows no handles when the edge is not selected', () => {
    const { container } = renderEdge({ waypoints: WAYPOINTS, onWaypointDrag: () => {} }, false);
    expect(handleCount(container)).toBe(0);
  });

  it('keeps the waypoint-routed path in the viewer', () => {
    const editable = renderEdge({ waypoints: WAYPOINTS, onWaypointDrag: () => {} });
    const editablePath = edgePath(editable.container);
    cleanup();
    const viewer = renderEdge({ waypoints: WAYPOINTS });

    expect(editablePath).toBeTruthy();
    expect(edgePath(viewer.container)).toBe(editablePath);
  });
});
