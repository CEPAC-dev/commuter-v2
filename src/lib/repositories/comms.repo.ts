import "server-only";
import type {
  AdminActivityNotification,
  AuditLog,
  ChatReadState,
  ChatReport,
  Notification,
  NotificationTemplate,
  PushSubscription,
  Rating,
  RideIncident,
  RideIncidentTrip,
  SupportConversation,
  SupportMessage,
  TripMessage,
  TripReport,
} from "@prisma/client";

export function mapNotificationToDto(row: Notification) {
  return {
    _id: row.id,
    id: row.id,
    userId: row.userId,
    type: row.type,
    title: row.title,
    body: row.body,
    titleAr: row.titleAr,
    bodyAr: row.bodyAr,
    data: row.data ?? {},
    sentAt: row.sentAt,
    deliveryStatus: row.deliveryStatus,
    deliveredAt: row.deliveredAt,
    seenAt: row.seenAt,
    isRead: row.isRead,
    readAt: row.readAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapNotificationTemplateToDto(row: NotificationTemplate) {
  return {
    _id: row.id,
    id: row.id,
    name: row.name,
    title: row.title,
    message: row.message,
    titleAr: row.titleAr,
    messageAr: row.messageAr,
    icon: row.icon,
    style: row.style,
    linkUrl: row.linkUrl,
    linkLabel: row.linkLabel,
    linkLabelAr: row.linkLabelAr,
    createdBy: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapAdminActivityNotificationToDto(
  row: AdminActivityNotification,
) {
  return {
    _id: row.id,
    id: row.id,
    adminId: row.adminId,
    eventType: row.eventType,
    dedupeKey: row.dedupeKey,
    title: row.title,
    body: row.body,
    data: row.data ?? {},
    isRead: row.isRead,
    readAt: row.readAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapPushSubscriptionToDto(row: PushSubscription) {
  return {
    _id: row.id,
    id: row.id,
    userId: row.userId,
    endpoint: row.endpoint,
    expirationTime: row.expirationTime,
    keys: {
      p256dh: row.keyP256dh,
      auth: row.keyAuth,
    },
    userAgent: row.userAgent,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapTripMessageToDto(row: TripMessage) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    senderId: row.senderId,
    senderRole: row.senderRole,
    kind: row.kind,
    presetKey: row.presetKey,
    text: row.text,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapChatReadStateToDto(row: ChatReadState) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    userId: row.userId,
    lastReadAt: row.lastReadAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapChatReportToDto(row: ChatReport) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    rideId: row.rideId,
    reporterId: row.reporterId,
    reporterRole: row.reporterRole,
    reason: row.reason,
    note: row.note,
    status: row.status,
    adminNote: row.adminNote,
    reviewedBy: row.reviewedById,
    reviewedAt: row.reviewedAt,
    snapshot: row.snapshot,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapSupportConversationToDto(row: SupportConversation) {
  return {
    _id: row.id,
    id: row.id,
    userId: row.userId,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    category: row.category,
    status: row.status,
    lastMessage: row.lastMessage,
    lastMessageAt: row.lastMessageAt,
    customerLastReadAt: row.customerLastReadAt,
    adminLastReadAt: row.adminLastReadAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapSupportMessageToDto(row: SupportMessage) {
  return {
    _id: row.id,
    id: row.id,
    conversationId: row.conversationId,
    senderId: row.senderId,
    senderRole: row.senderRole,
    text: row.text,
    eventType: row.eventType,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapRatingToDto(row: Rating) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    userId: row.userId,
    driverRating: row.driverRating,
    carRating: row.carRating,
    feedback: row.feedback,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapRideIncidentToDto(
  row: RideIncident & { trips?: RideIncidentTrip[] },
) {
  return {
    _id: row.id,
    id: row.id,
    rideId: row.rideId,
    driverId: row.driverId,
    type: row.type,
    note: row.note,
    rideStatusAtReport: row.rideStatusAtReport,
    status: row.status,
    resolution: row.resolution,
    adminNote: row.adminNote,
    resolvedBy: row.resolvedById,
    resolvedAt: row.resolvedAt,
    affectedTrips: (row.trips ?? []).map((t) => ({
      tripId: t.tripId,
      needsFollowUp: t.needsFollowUp,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapTripReportToDto(row: TripReport) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    userId: row.userId,
    driverId: row.driverId,
    category: row.category,
    description: row.description,
    status: row.status,
    adminNote: row.adminNote,
    reviewedBy: row.reviewedById,
    reviewedAt: row.reviewedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapAuditLogToDto(row: AuditLog) {
  return {
    _id: row.id,
    id: row.id,
    tripId: row.tripId,
    rideId: row.rideId,
    userId: row.userId,
    driverId: row.driverId,
    status: row.status,
    previousStatus: row.previousStatus,
    action: row.action,
    description: row.description,
    stationIndex: row.stationIndex,
    stationName: row.stationName,
    boardingCount: row.boardingCount,
    alightingCount: row.alightingCount,
    actionTimestamp: row.actionTimestamp,
    metadata: row.metadata ?? {},
    actorType: row.actorType,
    actorId: row.actorId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
