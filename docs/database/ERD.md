# BorrowBox — entity-relationship diagram

Phase 10 (release candidate). Source of truth: `apps/api/prisma/schema.prisma`.
Cardinality notation is Mermaid's: `||--o{` = one-to-many,
`||--||` = one-to-one. `Restrict` / `Cascade` / `SetNull` are the
`onDelete` behaviours from the schema; see `docs/database/schema.md`.
Saved items (Phase 9) are included: a user saves a listing, and
the save row is deleted with either side (both FKs Cascade).

```mermaid
erDiagram
    User ||--o| UserProfile : "has (1:1, Cascade)"
    User ||--o{ Listing : "owns"
    User ||--o{ Booking : "owns (owner)"
    User ||--o{ Booking : "borrows (borrower)"
    User ||--o{ AvailabilityBlock : "creates"
    User ||--o{ BookingEvent : "acts (nullable)"
    User ||--o{ Message : "sends"
    User ||--o{ Notification : "receives"
    User ||--o{ Review : "writes"
    User ||--o{ Review : "receives"
    User ||--o{ Report : "files"
    User ||--o{ Report : "assigned to (nullable)"
    User ||--o{ Dispute : "opens"
    User ||--o{ Dispute : "resolves (nullable)"
    User ||--o{ Attachment : "uploads"
    User ||--o{ AuditLog : "actor (nullable)"
    User ||--o{ SavedItem : "saves (Cascade)"

    Category ||--o{ Category : "parent / children (SetNull)"
    Category ||--o{ Listing : "contains"

    Listing ||--o{ ListingImage : "has (Cascade)"
    Listing ||--o{ AvailabilityBlock : "has (Cascade)"
    Listing ||--o{ Booking : "booked"
    Listing ||--o{ SavedItem : "saved by (Cascade)"

    Booking ||--o{ BookingEvent : "history (Cascade)"
    Booking ||--o| Handover : "has (1:1, Cascade)"
    Booking ||--o| ReturnRecord : "has (1:1, Cascade)"
    Booking ||--o| Conversation : "has (1:1, Cascade)"
    Booking ||--o{ Review : "reviewed"
    Booking ||--o{ Dispute : "disputed"

    Conversation ||--o{ Message : "has (Cascade)"

    User {
        uuid id PK
        citext email "unique, case-insensitive"
        string passwordHash
        string displayName
        UserRole role
        AccountStatus status
        timestamptz emailVerifiedAt "nullable"
        timestamptz deletedAt "nullable, soft delete"
    }
    UserProfile {
        uuid id PK
        uuid userId FK "unique"
        text bio "nullable"
        string avatarKey "nullable"
        string approximateArea "nullable"
        ContactMethod preferredContact
        string timezone
    }
    Category {
        uuid id PK
        string name "unique"
        string slug "unique"
        uuid parentId FK "nullable, self"
        boolean active
    }
    Listing {
        uuid id PK
        uuid ownerId FK "Restrict"
        uuid categoryId FK "Restrict"
        string slug "unique"
        string title
        string description
        ListingCondition condition
        ListingStatus status
        LendingMode lendingMode
        decimal optionalFee "nullable, >= 0"
        string feeCurrency "default BDT"
        int quantity "default 1"
        string pickupArea
        timestamptz deletedAt "nullable, soft delete"
    }
    ListingImage {
        uuid id PK
        uuid listingId FK "Cascade"
        string storageKey
        string altText "nullable"
        int sortOrder
    }
    AvailabilityBlock {
        uuid id PK
        uuid listingId FK "Cascade"
        timestamptz startAt
        timestamptz endAt
        uuid createdById FK "nullable, SetNull"
    }
    Booking {
        uuid id PK
        uuid listingId FK "Restrict"
        uuid ownerId FK "Restrict"
        uuid borrowerId FK "Restrict"
        timestamptz startAt
        timestamptz endAt
        tstzrange period "generated, [start, end)"
        BookingStatus status
        string requestMessage "nullable"
    }
    BookingEvent {
        uuid id PK
        uuid bookingId FK "Cascade"
        uuid actorId FK "nullable, SetNull"
        BookingEventType eventType
        BookingStatus fromStatus "nullable"
        BookingStatus toStatus "nullable"
    }
    Handover {
        uuid id PK
        uuid bookingId FK "unique, Cascade"
        timestamptz ownerConfirmedAt "nullable"
        timestamptz borrowerConfirmedAt "nullable"
    }
    ReturnRecord {
        uuid id PK
        uuid bookingId FK "unique, Cascade"
        timestamptz borrowerRequestedAt "nullable"
        timestamptz ownerConfirmedAt "nullable"
    }
    Conversation {
        uuid id PK
        uuid bookingId FK "unique, Cascade"
    }
    Message {
        uuid id PK
        uuid conversationId FK "Cascade"
        uuid senderId FK "Restrict"
        string body
        timestamptz readAt "nullable"
    }
    Notification {
        uuid id PK
        uuid userId FK "Cascade"
        NotificationType type
        TargetType targetType
        uuid targetId
        timestamptz readAt "nullable"
    }
    Review {
        uuid id PK
        uuid bookingId FK "Restrict"
        uuid reviewerId FK "Restrict"
        uuid revieweeId FK "Restrict"
        int rating "CHECK 1-5"
        ReviewStatus status
    }
    Report {
        uuid id PK
        uuid reporterId FK "Restrict"
        TargetType targetType
        uuid targetId
        ReportReason reason
        ReportStatus status
        uuid assignedToId FK "nullable, SetNull"
    }
    Dispute {
        uuid id PK
        uuid bookingId FK "Restrict"
        uuid openedById FK "Restrict"
        DisputeStatus status
        DisputeResolution resolution "nullable"
        uuid resolvedById FK "nullable, SetNull"
    }
    Attachment {
        uuid id PK
        uuid uploaderId FK "Restrict"
        TargetType targetType
        uuid targetId
        string storageKey
        int sizeBytes
    }
    AuditLog {
        uuid id PK
        uuid actorId FK "nullable, SetNull"
        string action
        TargetType targetType
        uuid targetId
        json metadataJson "nullable"
    }
```

## Reading the diagram

- **Users** sit at the centre: one profile, many listings, bookings
  on both sides, and all trust records (reviews, reports, disputes,
  attachments, audit logs).
- **A booking is the centre of the lending flow.** Everything that
  happens to a booking — events, handover, return, conversation,
  reviews, disputes — hangs off it, and the booking itself can
  never be hard-deleted while that history exists (`Restrict` on
  all its foreign keys).
- **One-to-one rows** (profile, handover, return record,
  conversation) are separate tables with a unique `bookingId` /
  `userId`, not extra columns on the parent, so each has its own
  lifecycle and timestamps.
- **Polymorphic rows** (Notification, Report, Attachment, AuditLog)
  reference their target through `(targetType, targetId)` with no
  database foreign key — see `docs/database/schema.md` for how
  that integrity is maintained.
