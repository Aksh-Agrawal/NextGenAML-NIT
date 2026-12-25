'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api, type AlertItem } from '@/lib/api'
import { getRiskColor, getRiskFromScore } from '@/lib/utils'
import * as d3 from 'd3'

const NO_LINKS: Awaited<ReturnType<typeof api.graphLinks>> = []

interface MiniGraphProps {
  alerts: AlertItem[]
}

export function MiniGraph({ alerts }: MiniGraphProps) {
  const svgRef = useRef<SVGSVGElement>(null)
  const router = useRouter()
  const ids = alerts.map((alert) => alert.account_id)
  const { data: transfers = NO_LINKS } = useQuery({
    queryKey: ['graphLinks', ids], queryFn: () => api.graphLinks(ids), enabled: ids.length > 0, placeholderData: keepPreviousData,
  })
  // The parent makes a new list on every render; redraw only when something in it changed.
  const drawing = JSON.stringify([alerts.map((alert) => [alert.account_id, alert.risk_score]), transfers])

  useEffect(() => {
    if (!svgRef.current || alerts.length === 0) return

    const svg = d3.select(svgRef.current)
    svg.selectAll('*').remove()

    const W = svgRef.current.clientWidth || 400
    const H = svgRef.current.clientHeight || 320

    const nodes = alerts.slice(0, 20).map((a) => ({
      id: a.account_id,
      risk: a.risk_score,
      r: 6 + (a.risk_score / 100) * 10,
    }))

    // Only real transfers. d3 writes into the links it is given, so it gets copies.
    const shown = new Set(nodes.map((node) => node.id))
    const links = transfers.filter((t) => shown.has(t.source) && shown.has(t.target)).map((t) => ({ ...t }))

    const sim = d3
      .forceSimulation(nodes as any)
      .force('link', d3.forceLink(links).id((d: any) => d.id).distance(60).strength(0.3))
      .force('charge', d3.forceManyBody().strength(-120))
      .force('x', d3.forceX(W / 2).strength(0.08))
      .force('y', d3.forceY(H / 2).strength(0.12))
      .force('collision', d3.forceCollide((d: any) => d.r + 4))

    const g = svg.append('g')

    // Edges
    const edgeEl = g
      .selectAll('.edge')
      .data(links)
      .enter()
      .append('line')
      .attr('class', 'edge-path')
      .attr('stroke', (d) => (d.is_suspicious ? 'var(--accent-red)' : 'var(--text-muted)'))
      .attr('stroke-width', (d) => (d.is_suspicious ? 1.5 : 1))
      .attr('stroke-opacity', (d) => (d.is_suspicious ? 0.8 : 0.35))

    // Nodes
    const nodeGroup = g
      .selectAll('.node')
      .data(nodes)
      .enter()
      .append('g')
      .attr('class', 'node')
      .style('cursor', 'pointer')
      .on('click', (e, d) => router.push(`/bank/fund-flow?account=${encodeURIComponent(d.id)}`)
      )

    nodeGroup
      .append('circle')
      .attr('r', 0)
      .attr('fill', (d) => {
        const level = getRiskFromScore(d.risk)
        return getRiskColor(level)
      })
      .attr('fill-opacity', 0.9)
      .attr('stroke', (d) => {
        const level = getRiskFromScore(d.risk)
        return getRiskColor(level)
      })
      .attr('stroke-width', 1.5)
      .attr('stroke-opacity', 0.5)
      .transition()
      .duration(500)
      .delay((_, i) => i * 40)
      .attr('r', (d) => d.r)

    // Hover effect
    nodeGroup
      .on('mouseover', function(e, d) {
        d3.select(this).select('circle')
          .transition().duration(100)
          .attr('r', d.r * 1.3)
          .attr('stroke-width', 3)
      })
      .on('mouseout', function(e, d) {
        d3.select(this).select('circle')
          .transition().duration(100)
          .attr('r', d.r)
          .attr('stroke-width', 1.5)
      })

    sim.on('tick', () => {
      // Most accounts have no link here, so nothing else would hold them inside the panel.
      nodes.forEach((d: any) => {
        d.x = Math.max(d.r, Math.min(W - d.r, d.x))
        d.y = Math.max(d.r, Math.min(H - d.r, d.y))
      })
      edgeEl
        .attr('x1', (d: any) => d.source.x)
        .attr('y1', (d: any) => d.source.y)
        .attr('x2', (d: any) => d.target.x)
        .attr('y2', (d: any) => d.target.y)

      nodeGroup.attr('transform', (d: any) => `translate(${d.x},${d.y})`)
    })

    return () => {
      sim.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawing, router])

  return (
    <div style={{ flex: 1, position: 'relative', minHeight: 200 }}>
      <svg
        ref={svgRef}
        className="graph-canvas"
        width="100%"
        height="100%"
        style={{ display: 'block', background: 'transparent' }}
      />
      {alerts.length === 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-muted)',
            fontSize: 13,
          }}
        >
          No flagged accounts to display
        </div>
      )}
    </div>
  )
}
