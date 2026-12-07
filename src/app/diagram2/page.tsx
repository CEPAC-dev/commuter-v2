import type { CSSProperties, ReactNode } from "react";

const theme = {
  text: {
    primary: "#1f2937",
    secondary: "#4b5563",
    tertiary: "#6b7280",
  },
  bg: { editor: "#f9fafb" },
  fill: { tertiary: "#ffffff" },
  stroke: { primary: "#d1d5db", secondary: "#9ca3af" },
  accent: { primary: "#2563eb" },
};

function Stack({
  children,
  gap = 0,
  style,
}: {
  children: ReactNode;
  gap?: number;
  style?: CSSProperties;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap, ...style }}>
      {children}
    </div>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <section
      style={{
        border: `1px solid ${theme.stroke.primary}`,
        borderRadius: 10,
        overflow: "hidden",
      }}
    >
      {children}
    </section>
  );
}

function CardHeader({ children }: { children: ReactNode }) {
  return <div style={{ padding: "12px 14px", fontWeight: 600 }}>{children}</div>;
}

function CardBody({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return <div style={style}>{children}</div>;
}

function H1({ children }: { children: ReactNode }) {
  return <h1 style={{ margin: "0 0 8px", fontSize: 28 }}>{children}</h1>;
}

function H2({ children }: { children: ReactNode }) {
  return <h2 style={{ margin: 0, fontSize: 21 }}>{children}</h2>;
}

function Text({
  children,
  tone,
  size,
  as: Tag = "p",
  weight,
}: {
  children: ReactNode;
  tone?: "secondary" | "tertiary";
  size?: "small";
  as?: "p" | "span";
  weight?: "semibold";
}) {
  return (
    <Tag
      style={{
        margin: size === "small" ? "8px 0 0" : 0,
        color: tone ? theme.text[tone] : theme.text.primary,
        fontSize: size === "small" ? 12 : undefined,
        fontWeight: weight === "semibold" ? 600 : undefined,
      }}
    >
      {children}
    </Tag>
  );
}

function useHostTheme() {
  return theme;
}

const journey = [
  { x: 80, y: 155, label: "For businesses", sub: "Discover" },
  { x: 250, y: 155, label: "Company setup", sub: "Verify billing" },
  { x: 420, y: 155, label: "Teams and rules", sub: "Invite / cost center" },
  { x: 590, y: 155, label: "Plan rides", sub: "Recurring or one-off" },
  { x: 760, y: 155, label: "Approval", sub: "Policy decision" },
  { x: 930, y: 155, label: "Trip operations", sub: "Existing dispatch" },
  { x: 930, y: 350, label: "Employee trip", sub: "Pickup / status" },
  { x: 760, y: 350, label: "Reports", sub: "Cost and usage" },
  { x: 590, y: 350, label: "Settlement", sub: "Invoice or prepaid" },
];

const dataNodes = [
  {
    x: 60,
    y: 80,
    w: 170,
    h: 62,
    label: "Organization",
    sub: "Billing / terms",
  },
  {
    x: 290,
    y: 80,
    w: 190,
    h: 62,
    label: "Membership",
    sub: "User + scoped role",
  },
  { x: 540, y: 80, w: 180, h: 62, label: "Policy", sub: "Limits / approvers" },
  {
    x: 780,
    y: 80,
    w: 190,
    h: 62,
    label: "Cost center",
    sub: "Budget attribution",
  },
  {
    x: 60,
    y: 250,
    w: 170,
    h: 62,
    label: "Commute program",
    sub: "Recurring schedule",
  },
  {
    x: 290,
    y: 250,
    w: 190,
    h: 62,
    label: "Occurrence",
    sub: "One scheduled run",
  },
  { x: 540, y: 250, w: 180, h: 62, label: "Request", sub: "Grouped booking" },
  { x: 780, y: 250, w: 190, h: 62, label: "Trip", sub: "Dispatch / lifecycle" },
  {
    x: 290,
    y: 420,
    w: 190,
    h: 62,
    label: "Payment",
    sub: "Request or Trip ID",
  },
  {
    x: 540,
    y: 420,
    w: 180,
    h: 62,
    label: "Invoice",
    sub: "Periodic statement",
  },
  { x: 780, y: 420, w: 190, h: 62, label: "Employee User", sub: "Beneficiary" },
];

export default function B2BExperienceAndData() {
  const theme = useHostTheme();
  return (
    <Stack
      gap={14}
      style={{ maxWidth: 1120, padding: 20, color: theme.text.primary }}
    >
      <div>
        <H1>Commuter B2B — recommended flows</H1>
        <Text tone="secondary">
          Coordinator-led booking, recurring commutes, organization policies,
          invoice or prepaid settlement.
        </Text>
      </div>

      <Card>
        <CardHeader>1. Business-user journey</CardHeader>
        <CardBody style={{ padding: 10 }}>
          <svg
            viewBox="0 0 1040 460"
            role="img"
            aria-label="Commuter B2B business-user journey"
            style={{ display: "block", width: "100%", height: "auto" }}
          >
            <rect
              x="18"
              y="62"
              width="1004"
              height="360"
              rx="10"
              fill={theme.bg.editor}
              stroke={theme.stroke.primary}
              strokeWidth="1.2"
            />

            {journey.map((node, index) => {
              const next = journey[index + 1];
              let edge = null;
              if (next) {
                if (index < 5) {
                  edge = (
                    <path
                      d={`M ${node.x + 82} ${node.y} L ${next.x - 82} ${next.y}`}
                      fill="none"
                      stroke={theme.stroke.secondary}
                      strokeWidth="1.5"
                    />
                  );
                } else if (index === 5) {
                  edge = (
                    <path
                      d={`M ${node.x} ${node.y + 42} L ${next.x} ${next.y - 42}`}
                      fill="none"
                      stroke={theme.stroke.secondary}
                      strokeWidth="1.5"
                    />
                  );
                } else if (index > 5) {
                  edge = (
                    <path
                      d={`M ${node.x - 82} ${node.y} L ${next.x + 82} ${next.y}`}
                      fill="none"
                      stroke={theme.stroke.secondary}
                      strokeWidth="1.5"
                    />
                  );
                }
              }
              return (
                <g key={node.label}>
                  {edge}
                  <rect
                    x={node.x - 82}
                    y={node.y - 42}
                    width="164"
                    height="84"
                    rx="8"
                    fill={theme.fill.tertiary}
                    stroke={theme.stroke.primary}
                    strokeWidth="1.2"
                  />
                  <text
                    x={node.x}
                    y={node.y - 8}
                    textAnchor="middle"
                    fill={theme.text.primary}
                    fontSize="13"
                    fontWeight="600"
                  >
                    {node.label}
                  </text>
                  <text
                    x={node.x}
                    y={node.y + 13}
                    textAnchor="middle"
                    fill={theme.text.secondary}
                    fontSize="11"
                  >
                    {node.sub}
                  </text>
                </g>
              );
            })}

            <path
              d="M 930 392 C 930 430, 590 430, 590 392"
              fill="none"
              stroke={theme.accent.primary}
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
            <text
              x="760"
              y="436"
              textAnchor="middle"
              fill={theme.text.tertiary}
              fontSize="11"
            >
              reconciliation loop
            </text>
          </svg>
          <Text size="small" tone="tertiary">
            The solid path creates and operates trips; the dashed loop feeds
            trip totals into reports and settlement.
          </Text>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>2. Data and aggregate architecture</CardHeader>
        <CardBody style={{ padding: 10 }}>
          <svg
            viewBox="0 0 1040 540"
            role="img"
            aria-label="Commuter B2B data and aggregate architecture"
            style={{ display: "block", width: "100%", height: "auto" }}
          >
            <rect
              x="18"
              y="35"
              width="1004"
              height="470"
              rx="10"
              fill={theme.bg.editor}
              stroke={theme.stroke.primary}
              strokeWidth="1.2"
            />

            <path
              d="M 230 111 L 290 111"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 480 111 L 540 111"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 720 111 L 780 111"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 145 142 L 145 250"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 230 281 L 290 281"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 480 281 L 540 281"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 720 281 L 780 281"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 385 312 L 385 420"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 540 451 L 480 451"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 780 451 L 720 451"
              fill="none"
              stroke={theme.stroke.secondary}
              strokeWidth="1.4"
            />
            <path
              d="M 875 312 L 875 420"
              fill="none"
              stroke={theme.accent.primary}
              strokeWidth="1.6"
            />

            {dataNodes.map((node) => (
              <g key={node.label}>
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.w}
                  height={node.h}
                  rx="8"
                  fill={theme.fill.tertiary}
                  stroke={theme.stroke.primary}
                  strokeWidth="1.2"
                />
                <text
                  x={node.x + node.w / 2}
                  y={node.y + 25}
                  textAnchor="middle"
                  fill={theme.text.primary}
                  fontSize="13"
                  fontWeight="600"
                >
                  {node.label}
                </text>
                <text
                  x={node.x + node.w / 2}
                  y={node.y + 47}
                  textAnchor="middle"
                  fill={theme.text.secondary}
                  fontSize="11"
                >
                  {node.sub}
                </text>
              </g>
            ))}

            <rect
              x="520"
              y="330"
              width="220"
              height="52"
              rx="8"
              fill={theme.bg.editor}
              stroke={theme.accent.primary}
              strokeWidth="1.6"
            />
            <text
              x="630"
              y="351"
              textAnchor="middle"
              fill={theme.text.primary}
              fontSize="12"
              fontWeight="700"
            >
              Canonical aggregate rule
            </text>
            <text
              x="630"
              y="369"
              textAnchor="middle"
              fill={theme.text.secondary}
              fontSize="11"
            >
              Request grouped / Trip operational
            </text>
          </svg>
          <Text size="small" tone="tertiary">
            Recommended compatibility rule: Payment.bookingId may reference a
            Request or standalone Trip. Add organization attribution only after
            the payer and employee beneficiary are distinguished.
          </Text>
        </CardBody>
      </Card>

      <H2>Design check result</H2>
      <Text>
        <Text as="span" weight="semibold">
          Request
        </Text>{" "}
        remains the grouped booking and commerce aggregate.{" "}
        <Text as="span" weight="semibold">
          Trip
        </Text>{" "}
        remains the execution and dispatch record.{" "}
        <Text as="span" weight="semibold">
          Payment.bookingId
        </Text>{" "}
        is retained temporarily as a polymorphic reference: Request ID or
        standalone Trip ID. No new MongoDB Booking model is needed.
      </Text>
    </Stack>
  );
}
