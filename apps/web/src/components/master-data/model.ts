// Bun API DTOs. IDs are plain UUID transport strings.
export type Id<Table extends string> = Table extends string ? string : never;
export type Role =
  | "super_admin"
  | "admin"
  | "operations"
  | "manager"
  | "approver"
  | "sales"
  | "analyst"
  | "viewer"
  | "checker"
  | "sales_encoder";
export type Base = { _id: string; id?: string; _creationTime?: number };
export type Window = { effectiveFrom: number; effectiveTo?: number };
export type Unit = Base &
  Window & {
    code: string;
    name: string;
    typeCode: string;
    parentId?: string;
    status: "active" | "inactive";
    organizationId?: string;
  };
export type Person = Base & {
  name: string;
  email: string;
  authSubject: string;
  userId?: string;
  role: Role;
  status: "active" | "disabled";
  orgUnitId?: string;
  employeeCode?: string;
  phone?: string;
  positionId?: string;
  supervisorSubject?: string;
  supervisorName?: string | null;
  positionLabel?: string | null;
  /** Sells from the truck in the Field app (Sales only); true when Truck selling is enabled. */
  selling?: boolean;
  /** SP-0194: the Field app mode the office picked (Customer mapping is the default). */
  appMode?: "mapping" | "visits" | "selling";
  appModes?: ("mapping" | "visits" | "selling")[];
  effectiveFrom?: number;
  updatedAt?: number;
  lastSignInAt?: number;
};
export type Position = Base & {
  code: string;
  label: string;
  category: string;
  active: boolean;
};
export type Coverage = Base & {
  municipalityCode?: string;
  barangayCode?: string;
  customerGroupId?: string;
  name: string;
  municipalityName?: string;
  provinceName?: string;
};
export type CoverageInput = {
  territoryType?: "location" | "customer_group";
  municipalityCodes?: string[];
  barangayCodes?: string[];
  customerGroupIds?: string[];
};
export type CustomerGroup = Base & { code: string; name: string };
export type Territory = Base &
  Window & {
    branchName?: string;
    salespersonNames?: string;
    storeCount?: number;
    places?: string;
    code: string;
    name: string;
    channel?: string;
    boundaryGeoJson?: string;
    territoryType?: "location" | "customer_group";
    status: "active" | "inactive";
  };
export type Route = Base &
  Window & {
    branchName?: string;
    territoryId?: string;
    territoryName?: string;
    salespersonNames?: string;
    storeCount?: number;
    code: string;
    name: string;
    weekdayTemplate?: number[];
    cycleDays?: number;
    status: "active" | "inactive";
  };
export type History = Base &
  Window & {
    orgUnitId?: string;
    orgUnitName?: string;
    profileId: string;
    personName?: string;
    actorSubject: string;
    actorName?: string;
    reason: string;
    role: Role;
    positionId?: string;
    supervisorId?: string;
    supervisorName?: string;
    supervisorProfileId?: string;
    name?: string;
    territoryId: string;
    territoryName?: string;
    routeId?: string;
    routeName?: string;
    outletId: string;
    outletName?: string;
    sequence?: number;
    kind?: "primary" | "secondary";
    primary?: boolean;
    source?: string;
    customerId: string;
    customerName?: string;
  };
export type Pin = Base &
  Window & {
    outletId: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    source: string;
    evidenceNote?: string;
    status: "pending" | "verified" | "rejected" | "superseded";
    proposedBy: string;
    proposerName?: string;
    verifiedBy?: string;
    verifierName?: string;
    reviewerReason?: string;
  };
export type Outlet = Base & {
  municipalityCode?: string;
  barangayCode?: string;
  /** Outlet lists only: the store's profile has a city or barangay. */
  hasPlace?: boolean;
  code: string;
  name: string;
  status: "active" | "inactive" | "prospect";
  enrolmentStatus?: "provisional" | "approved" | "rejected";
  custodianOrgUnitId: string;
  channel?: string;
  subchannel?: string;
  classification?: string;
  address?: string;
  directions?: string;
  contacts?: { name: string; phone?: string }[];
  salesPotential?: number;
  preferredWeekday?: number;
  visitFrequencyDays?: number;
  visitFrequencyPerMonth?: number | null;
  visitFrequencyPeriod?: string | null;
  visitFrequencyCount?: number | null;
  visitWindow?: string;
  territoryName?: string;
  customerGroupId?: string;
  territoryCode?: string;
  routeName?: string;
  routeCode?: string;
  creditLimitCentavos?: number;
};
export type Team = Base &
  Window & {
    memberCount?: number;
    code: string;
    name: string;
    orgUnitId: string;
    supervisorProfileId?: string;
    supervisorName?: string;
    status: "active" | "inactive";
  };
export type Customer = Base & {
  code: string;
  name: string;
  channel: string;
  territory: string;
  creditLimitCentavos: number;
  active: boolean;
};
export type Standard = Base &
  Window & {
    dailyCallsTarget?: number;
    productiveCallTargetPct?: number;
    workWithWeeklyMin?: number;
    workWithMonthlyMin?: number;
    productiveCallRule?: string;
    sellingWeekdays?: number[];
    notes?: string;
    sourceRef: string;
  };
export type Invitation = Base & {
  name?: string;
  email: string;
  role: Role;
  orgUnitId?: string;
  positionId?: string;
  status: "pending" | "accepted" | "revoked";
  emailState?: InvitationEmailState;
  employeeCode?: string;
  invitedAt?: number;
  emailAttemptedAt?: number;
};
export type Device = {
  branchName?: string;
  waitingItems?: number;
  waitingCheckedAt?: number;
  deviceId: string;
  profileId?: string;
  lost?: boolean;
  inventoryTag: string;
  employeeName: string | null;
  status: "active" | "suspended" | "revoked";
  model: string;
  platform: string;
  allowedApp?: string;
  osVersion?: string;
  appVersion?: string;
  lastSeenAt: number | null;
  statusReason?: string;
  statusAt: number | null;
  offlineLeaseExpiresAt: number | null;
};
export type DeviceReport = {
  device: Device;
  lastAcknowledgedAt: number | null;
  acknowledged: {
    kind: string;
    clientRequestId: string;
    serverAt: number;
    savedBeforeSwitchOff?: boolean;
    officeReviewed?: boolean;
    receivedAfterSwitchOff?: boolean;
    savedAt?: number | null;
    switchOffReason?:
      "phone_paused" | "phone_removed" | "person_inactive" | null;
  }[];
  acknowledgedMore: boolean;
  assignments?: {
    id: string;
    personName: string;
    from: number;
    to: number | null;
  }[];
  assignmentsMore?: boolean;
  history: {
    id?: string;
    action: string;
    at: number;
    actorName: string | null;
    reason: string | null;
  }[];
};
export type Enrolment = Base & {
  outletId: string;
  proposedByProfileId: string;
  proposedBy: string;
  proposedAt: number;
  status: "pending" | "approved" | "rejected";
  decisionReason?: string;
};
export type EnrolmentItem = {
  enrolment: Enrolment;
  outlet: Outlet;
  pin: Pin | null;
  proposerName: string;
  photoUrls: string[];
  cisUrl: string | null;
};
export type Page<T> = {
  page: T[];
  next?: string | null;
  continueCursor: string;
  isDone: boolean;
};
export type PageInput = {
  paginationOpts?: { numItems: number; cursor: string | null };
  q?: string;
  search?: string;
  limit?: number;
  cursor?: string | null;
  asOf?: number;
  status?: string;
  unassigned?: string;
};
export type Permissions = {
  capabilities: string[];
  role: Role;
  scopeUnitIds: string[];
  national?: boolean;
  /** SAP is connected: products/customers are SAP's (read-only here). */
  sapOwnsMasters?: boolean;
  /** SAP is connected: prices are SAP's (read-only here). */
  sapOwnsPrices?: boolean;
};
export type Health = {
  asOf: number;
  comparisonNote: string;
  items: {
    key: string;
    label: string;
    count: number | null;
    atLeast?: number;
    target: number;
    prior: number | null;
    trend: number[];
    fix: string;
    href: string;
  }[];
};
export type Product = Base & {
  createdAt?: number;
  code: string;
  name: string;
  category: string;
  uom: string;
  baseUomId?: string;
  /** Set when the material was loaded from SAP; it stays read-only. */
  sapKey?: string | null;
  quantityScale?: number | string;
  active: boolean;
  uomDisplay: string;
  priceStatus: string;
  conversions: {
    fromCode: string;
    toCode: string;
    numerator: string | number;
    denominator: string | number;
  }[];
};
export type Documents = {
  profiles: Person;
  orgUnits: Unit;
  territories: Territory;
  routes: Route;
  outlets: Outlet;
  outletPins: Pin;
};
export type Doc<T extends keyof Documents> = Documents[T];
export type ReadMap = {
  "org/tree": Unit[];
  "org/types": (Base & { code: string; label: string; level: number })[];
  "org/permissions": Permissions;
  "org/setup-health": Health;
  "people/current": Person | null;
  "people/list": Page<Person>;
  "people/supervisor-options": Page<Person>;
  "people/history": History[];
  "people/invitations/list": Page<Invitation>;
  "org/teams/list": Page<Team>;
  "org/teams/detail": {
    team: Team;
    members: { membership: History; profile: Person }[];
  };
  "org/teams/member-history": History[];
  "org/teams/change-history": History[];
  "org/teams/supervisor-options": Page<Person>;
  "territories/list": Page<Territory>;
  "territories/detail": {
    territory: Territory;
    owner: History | null;
    coverage?: Coverage[];
  };
  "territories/places": {
    options: {
      code: string;
      name: string;
      municipalityName?: string;
      provinceName?: string;
    }[];
    hasMore: boolean;
  };
  "customer-groups/list": Page<CustomerGroup>;
  "territories/salespeople-at": History[];
  "territories/ownership-history": History[];
  "territories/routes/list": Page<Route>;
  "territories/routes/detail": {
    route: Route;
    territory: History | null;
    salespeople: History[];
  };
  "territories/routes/history": {
    territories: History[];
    salespeople: History[];
  };
  "outlets/list": Page<Outlet>;
  "outlets/detail": {
    outlet: Outlet;
    customerLink: History | null;
    assignment: History | null;
    pin: Pin | null;
  };
  "outlets/customer-history": History[];
  "outlets/pin-history": Pin[];
  "outlets/unassigned": Page<Outlet>;
  "outlets/assignments/history": History[];
  "outlets/assignments/route-stops": History[];
  "outlets/assignments/territory-roster": History[];
  "outlets/pins/queue": Page<Pin & { outlet: Outlet }>;
  "outlets/enrolment/pending": Page<EnrolmentItem>;
  "outlets/enrolment/mine": Page<EnrolmentItem>;
  "outlets/enrolment/notifications": (Base & {
    kind: "proposed" | "approved" | "rejected";
    outletName: string;
    outletCode: string;
    actorName: string;
    createdAt: number;
    reason?: string;
  })[];
  "outlets/enrolment/code-format": {
    prefix: string;
    digits: number;
    example: string;
  };
  "people/devices/list": Page<Device>;
  "people/devices/report": DeviceReport;
  "catalog/customers/list": Page<Customer>;
  "catalog/products/list": Page<Product>;
  "catalog/uoms": (Base & {
    code: string;
    name: string;
    dimension: string;
    decimalPlaces: number;
    active?: boolean;
  })[];
  "catalog/positions": Position[];
  "catalog/standards": {
    definition: {
      rules: { code: string; label: string }[];
      activities: { code: string; label: string }[];
      defaultSellingWeekdays: number[];
      ruleVersion: string;
    };
    positions: {
      positionId: string;
      label: string;
      code: string;
      standard: Standard | null;
    }[];
  };
};
export type AssignmentChoice = {
  outletId: string;
  territoryId: string;
  routeId?: string;
  sequence?: number;
};
type Reason = { reason: string };
type Future = Reason & { effectiveFrom: number };
type End = Reason & { effectiveTo: number };
type OutletProfile = {
  name: string;
  status?: "prospect" | "active";
  channel?: string;
  subchannel?: string;
  classification?: string;
  address?: string;
  directions?: string;
  salesPotential?: number;
  preferredWeekday?: number;
  visitFrequencyDays?: number;
  visitWindow?: string;
  contacts?: { name: string; phone?: string }[];
};
export type CommandMap = {
  "catalog/createPosition": {
    code: string;
    label: string;
    category: string;
  };
  "org/create": Future & {
    parentId: string;
    code: string;
    name: string;
    typeCode: string;
  };
  "org/edit": Reason & { unitId: string; name: string };
  "org/reparent": Future & { unitId: string; parentId: string };
  "org/deactivate": End & { unitId: string };
  "people/assign": Reason & {
    profileId: string;
    orgUnitId: string;
    role: Exclude<Role, "super_admin">;
    positionId?: string;
    supervisorId?: string;
    employeeCode?: string;
    phone?: string | null;
  };
  "people/invite": {
    email: string;
    name?: string;
    employeeCode?: string;
    role: Exclude<Role, "super_admin">;
    positionId?: string;
    orgUnitId?: string;
  };
  "people/revoke": { invitationId: string };
  "people/resend-invitation": { invitationId: string };
  "people/selling": { profileId: string; selling: boolean; reason?: string };
  "people/app-mode": ({ profileId: string } | { profileIds: string[] }) &
    (
      | { modes: ("mapping" | "visits" | "selling")[] }
      | { mode: "mapping" | "visits" | "selling" }
    ) & { reason?: string };
  "org/teams/create": Future & {
    code: string;
    name: string;
    orgUnitId: string;
    supervisorProfileId?: string | null;
  };
  "org/teams/edit": Future & {
    teamId: string;
    name: string;
    supervisorProfileId?: string | null;
  };
  "org/teams/addMember": Future & { teamId: string; profileId: string };
  "org/teams/removeMember": End & { teamId: string; profileId: string };
  "org/teams/deactivate": End & { teamId: string };
  "customer-groups/save": Reason & {
    customerGroupId?: string;
    code?: string;
    name: string;
  };
  "customer-groups/link-stores": Reason & {
    customerGroupId?: string;
    outletIds: string[];
  };
  "territories/create": Future &
    CoverageInput & {
      name: string;
      orgUnitId: string;
      profileId?: string;
      channel?: string;
      boundaryGeoJson?: string;
      effectiveTo?: number;
    };
  "territories/edit": Reason &
    CoverageInput & {
      territoryId: string;
      name: string;
      channel?: string;
      boundaryGeoJson?: string;
    };
  "territories/transferOwner": Future & {
    territoryId: string;
    orgUnitId: string;
  };
  "territories/assignSalesperson": Future & {
    territoryId: string;
    profileId: string;
    kind?: "primary" | "secondary";
  };
  "territories/endSalespersonAssignment": End & {
    assignmentId: string;
    replacementProfileId?: string;
  };
  "territories/deactivate": End & { territoryId: string };
  "territories/routes/create": Future & {
    territoryId: string;
    code: string;
    name: string;
    effectiveTo?: number;
    weekdayTemplate?: number[];
    cycleDays?: number;
  };
  "territories/routes/edit": Reason & {
    routeId: string;
    name: string;
    weekdayTemplate?: number[];
    cycleDays?: number;
  };
  "territories/routes/move": Future & { routeId: string; territoryId: string };
  "territories/routes/duplicateTemplate": Future & {
    routeId: string;
    territoryId: string;
    code: string;
    name: string;
  };
  "territories/routes/assignSalesperson": Future & {
    routeId: string;
    profileId: string;
    primary: boolean;
  };
  "territories/routes/endSalespersonAssignment": End & { assignmentId: string };
  "territories/routes/deactivate": End & { routeId: string };
  "outlets/create": Reason &
    OutletProfile & { code: string; custodianOrgUnitId: string };
  "outlets/edit": Reason & OutletProfile & { outletId: string };
  "outlets/deactivate": Reason & { outletId: string };
  "outlets/changeCustomerLink": Future & {
    outletId: string;
    customerId?: string;
    source: string;
  };
  "outlets/pins/propose": Reason & {
    outletId: string;
    latitude: number;
    longitude: number;
    radiusMeters?: number;
    source: string;
    evidenceNote?: string;
    effectiveFrom?: number;
  };
  "outlets/pins/decide": Reason & {
    pinId: string;
    decision: "verified" | "rejected";
  };
  "outlets/assignments/assign": Future & AssignmentChoice;
  "outlets/assignments/batchAssign": Future & {
    assignments: AssignmentChoice[];
  };
  "outlets/assignments/reorder": Future & {
    routeId: string;
    outletIds: string[];
  };
  "outlets/enrolment/decide": Reason & {
    enrolmentId: string;
    decision: "approved" | "rejected";
  };
  "people/devices/suspend": { deviceId: string; reason: string };
  "people/devices/revoke": { deviceId: string; reason: string };
  "people/devices/reinstate": { deviceId: string; reason: string };
  "people/devices/reassign": { deviceId: string; profileId: string };
  "people/devices/lost": { deviceId: string };
  "people/devices/reregister": { deviceId: string; profileId?: string };
  "catalog/saveProduct": Reason & {
    productId?: string;
    code?: string;
    name: string;
    category: string;
    baseUomId: string;
    quantityScale: number;
    active: boolean;
  };
  "catalog/saveCustomer": Reason & {
    customerId?: string;
    code?: string;
    name: string;
    channel: string;
    territory: string;
    creditLimitCentavos: number;
    active: boolean;
  };
};
export type CommandArgs<P extends keyof CommandMap> = CommandMap[P];
export type InvitationEmailState =
  "not_sent" | "accepted" | "failed" | "dev_sink";
export type InvitationDelivery = {
  invitationId: string;
  emailState: InvitationEmailState;
};
export type CommandResult<P extends keyof CommandMap> = P extends
  "people/invite" | "people/resend-invitation"
  ? InvitationDelivery
  : P extends "outlets/enrolment/decide"
    ? { code: string }
    : unknown;
