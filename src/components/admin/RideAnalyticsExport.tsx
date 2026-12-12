"use client";

import { useState, type FormEvent } from "react";
import { Download } from "lucide-react";
import { AdminCard } from "@/components/admin/layout";
import { VEHICLES } from "@/lib/config/vehicles";

function localDateValue(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function daysAgo(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return localDateValue(date);
}

export default function RideAnalyticsExport({
  regionCode,
}: {
  regionCode: string;
}) {
  const [fromDate, setFromDate] = useState(() => daysAgo(6));
  const [toDate, setToDate] = useState(() => localDateValue(new Date()));
  const [status, setStatus] = useState("completed");
  const [vehicleType, setVehicleType] = useState("");
  const [rideNumber, setRideNumber] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleExport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setMessage(null);

    try {
      const target = new URL(
        "/api/admin/rides/analytics-export",
        window.location.origin,
      );
      target.searchParams.set("region", regionCode);
      target.searchParams.set("from", fromDate);
      target.searchParams.set("to", toDate);
      target.searchParams.set("status", status);
      if (vehicleType) target.searchParams.set("vehicleType", vehicleType);
      if (rideNumber.trim()) {
        target.searchParams.set("rideNumber", rideNumber.trim());
      }

      const response = await fetch(target.toString());
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.error || "Unable to export ride analytics.");
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ride-analytics-${regionCode}-${fromDate}-to-${toDate}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      setMessage("Ride analytics workbook downloaded.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to export ride analytics.",
      );
    } finally {
      setLoading(false);
    }
  }

  const inputStyle = {
    minHeight: 40,
    padding: "8px 10px",
    border: "1px solid var(--color-border, #D9E2EC)",
    borderRadius: 6,
    background: "#fff",
    color: "var(--color-primary, #0B1E3D)",
    font: "inherit",
  };

  return (
    <AdminCard padding={20}>
      <div style={{ marginBottom: 14 }}>
        <h2
          style={{
            margin: 0,
            fontSize: 18,
            fontWeight: 700,
            color: "var(--color-primary, #0B1E3D)",
          }}
        >
          Ride analytics export
        </h2>
        <p
          style={{
            margin: "6px 0 0",
            color: "var(--color-muted)",
            fontSize: 14,
          }}
        >
          Export regional ride, stop, leg, and retained phone-location data.
        </p>
      </div>

      <form
        onSubmit={handleExport}
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "end",
          gap: 10,
        }}
      >
        <label
          style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 600 }}
        >
          From
          <input
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
            required
            style={inputStyle}
          />
        </label>
        <label
          style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 600 }}
        >
          To
          <input
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
            required
            style={inputStyle}
          />
        </label>
        <label
          style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 600 }}
        >
          Status
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            style={inputStyle}
          >
            <option value="completed">Completed</option>
            <option value="all">All statuses</option>
          </select>
        </label>
        <label
          style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 600 }}
        >
          Vehicle
          <select
            value={vehicleType}
            onChange={(event) => setVehicleType(event.target.value)}
            style={inputStyle}
          >
            <option value="">All vehicles</option>
            {Object.values(VEHICLES).map((vehicle) => (
              <option key={vehicle.key} value={vehicle.key}>
                {vehicle.label}
              </option>
            ))}
          </select>
        </label>
        <label
          style={{ display: "grid", gap: 5, fontSize: 13, fontWeight: 600 }}
        >
          Ride number
          <input
            type="number"
            min={1}
            step={1}
            value={rideNumber}
            onChange={(event) => setRideNumber(event.target.value)}
            placeholder="Any"
            style={{ ...inputStyle, width: 130 }}
          />
        </label>
        <button
          type="submit"
          disabled={loading}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            minHeight: 40,
            padding: "8px 14px",
            border: 0,
            borderRadius: 6,
            background: "var(--color-primary, #0B1E3D)",
            color: "#fff",
            font: "inherit",
            fontWeight: 700,
            cursor: loading ? "wait" : "pointer",
            opacity: loading ? 0.7 : 1,
          }}
        >
          <Download size={16} aria-hidden="true" />
          {loading ? "Preparing…" : "Download XLSX"}
        </button>
      </form>
      {message && (
        <p
          role="status"
          style={{ margin: "12px 0 0", color: "var(--color-muted)" }}
        >
          {message}
        </p>
      )}
    </AdminCard>
  );
}
