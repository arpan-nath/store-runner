import type { ClientErrorCode } from "@/lib/api";
import type { TicketStatus } from "@/types/api";
import type { ConnectionStatus } from "@/lib/ws";

export type Locale = "fr" | "en";

const fr = {
  navHome: "Accueil",
  navFloor: "Plancher",
  navRunner: "Runner",
  navStock: "Stock",
  navLabel: "Navigation principale",
  switchLocale: "Switch to English",
  resync: "Resynchroniser",
  loading: "Chargement…",
  syncFailed: "Données non actualisées. Vérifiez le réseau.",
  retry: "Réessayer",
  close: "Fermer",

  homeTitle: "Qui êtes-vous ?",
  homeIntro: "Choisissez votre prénom et votre zone, puis votre poste.",
  firstName: "Prénom",
  otherName: "Autre prénom",
  otherNamePlaceholder: "Saisir un prénom",
  floorZone: "Zone du plancher",
  chooseRole: "Votre poste",
  roleAssociate: "Associé Plancher",
  roleAssociateHint: "Demander un article sans quitter le client",
  roleRunner: "Runner Backstore",
  roleRunnerHint: "Traiter la file des demandes",
  quickStock: "Stock rapide",
  quickStockHint: "Corriger une quantité ou une disponibilité",
  nameRequired: "Choisissez d'abord votre prénom.",
  nameZoneRequired: "Choisissez d'abord votre prénom et votre zone.",
  identityNeeded: "Identifiez-vous pour continuer",
  editIdentity: "Modifier",

  mine: "Mes demandes",
  wholeStore: "Tout le magasin",
  activeRequests: "Demandes en cours",
  noActiveRequests: "Aucune demande en cours.",
  searchPlaceholder: "Nom, marque ou SKU",
  search: "Rechercher un article",
  clearSearch: "Effacer la recherche",
  categories: "Catégories",
  all: "Tout",
  noProducts: "Aucun article ne correspond.",
  emptyCatalog: "Le catalogue est vide.",
  outOfStock: "Rupture",
  inStock: "{n} en stock",
  requestVariant: "Demander {product}, taille {size}, {color}",
  variantUnavailable: "{product}, taille {size}, {color} : rupture",
  sending: "Envoi…",
  sent: "Envoyé",
  ticketSent: "Demande {number} envoyée au runner",
  ticketFoundToast: "{number} : article trouvé, il arrive",
  ticketOutToast: "{number} : article introuvable en réserve ({item})",

  altTitle: "Alternative proposée",
  altInsteadOf: "Au lieu de",
  altAccept: "Accepter",
  altDecline: "Refuser",
  altGone: "Cette alternative n'est plus en stock. Refusez-la pour relancer le runner.",
  altAccepted: "{number} : alternative acceptée",
  altDeclined: "{number} : alternative refusée",

  size: "Taille",
  location: "Emplacement",
  noLocation: "Sans empl.",
  zone: "Zone",
  requested: "Demandé",
  alternative: "Alternative",

  queue: "File des demandes",
  activeTickets: "{n} en cours",
  soundOn: "Son activé",
  soundOff: "Son coupé",
  soundBlocked: "Touchez l'écran pour activer le son des alertes.",
  newTicket: "Nouvelle demande {number}",
  emptyQueue: "Aucune demande en attente",
  emptyQueueHint: "Les nouvelles demandes s'affichent ici automatiquement.",
  haveItem: "J'ai l'item",
  noItem: "Je n'ai pas l'item",
  proposeAlt: "Proposer une alternative",
  delivered: "Livré",
  waitingAnswer: "En attente de réponse de l'associé…",
  useAlternative: "Alternative acceptée : prendre cet article",
  declinedNote: "Alternative refusée ({item})",
  verifyItem: "Vérifiez l'article à remettre : demandé ou alternative.",
  stockGone: "Signalé en rupture",
  doneFound: "{number} marqué trouvé",
  doneOut: "{number} : rupture enregistrée",
  doneProposed: "{number} : alternative envoyée",
  doneDelivered: "{number} livré",
  altDrawerTitle: "Alternatives en stock",
  noAlternatives: "Aucune autre taille ou couleur en stock.",
  proposeVariant: "Proposer taille {size}, {color}",

  stockTitle: "Stock rapide",
  requestable: "Demandable",
  notRequestable: "Bloquée",
  available: "Disponible",
  unavailable: "Indisponible",
  addOne: "Ajouter 1 : {sku}",
  removeOne: "Retirer 1 : {sku}",
  setZero: "Mettre à 0 : {sku}",
  toggleAvailability: "Disponibilité : {sku}",
  quantity: "Quantité",
} as const;

export type MessageKey = keyof typeof fr;
type Dictionary = Record<MessageKey, string>;

const en: Dictionary = {
  navHome: "Home",
  navFloor: "Floor",
  navRunner: "Runner",
  navStock: "Stock",
  navLabel: "Main navigation",
  switchLocale: "Passer en français",
  resync: "Resync",
  loading: "Loading…",
  syncFailed: "Data is not up to date. Check the network.",
  retry: "Try again",
  close: "Close",

  homeTitle: "Who are you?",
  homeIntro: "Pick your first name and zone, then your station.",
  firstName: "First name",
  otherName: "Other first name",
  otherNamePlaceholder: "Type a first name",
  floorZone: "Floor zone",
  chooseRole: "Your station",
  roleAssociate: "Floor Associate",
  roleAssociateHint: "Request an item without leaving the customer",
  roleRunner: "Backstore Runner",
  roleRunnerHint: "Work through the request queue",
  quickStock: "Quick stock",
  quickStockHint: "Correct a quantity or availability",
  nameRequired: "Pick your first name first.",
  nameZoneRequired: "Pick your first name and zone first.",
  identityNeeded: "Identify yourself to continue",
  editIdentity: "Edit",

  mine: "My requests",
  wholeStore: "Whole store",
  activeRequests: "Active requests",
  noActiveRequests: "No active requests.",
  searchPlaceholder: "Name, brand or SKU",
  search: "Search for an item",
  clearSearch: "Clear search",
  categories: "Categories",
  all: "All",
  noProducts: "No matching items.",
  emptyCatalog: "The catalogue is empty.",
  outOfStock: "Out of stock",
  inStock: "{n} in stock",
  requestVariant: "Request {product}, size {size}, {color}",
  variantUnavailable: "{product}, size {size}, {color}: out of stock",
  sending: "Sending…",
  sent: "Sent",
  ticketSent: "Request {number} sent to the runner",
  ticketFoundToast: "{number}: item found, on its way",
  ticketOutToast: "{number}: item not found in the backstore ({item})",

  altTitle: "Alternative proposed",
  altInsteadOf: "Instead of",
  altAccept: "Accept",
  altDecline: "Decline",
  altGone: "This alternative is no longer in stock. Decline it to send the runner back.",
  altAccepted: "{number}: alternative accepted",
  altDeclined: "{number}: alternative declined",

  size: "Size",
  location: "Location",
  noLocation: "No location",
  zone: "Zone",
  requested: "Requested",
  alternative: "Alternative",

  queue: "Request queue",
  activeTickets: "{n} active",
  soundOn: "Sound on",
  soundOff: "Sound off",
  soundBlocked: "Tap the screen to enable alert sounds.",
  newTicket: "New request {number}",
  emptyQueue: "No requests waiting",
  emptyQueueHint: "New requests appear here automatically.",
  haveItem: "I have the item",
  noItem: "I don't have the item",
  proposeAlt: "Propose an alternative",
  delivered: "Delivered",
  waitingAnswer: "Waiting for the associate's answer…",
  useAlternative: "Alternative accepted: pick this item",
  declinedNote: "Alternative declined ({item})",
  verifyItem: "Check which item to hand over: requested or alternative.",
  stockGone: "Reported out of stock",
  doneFound: "{number} marked as found",
  doneOut: "{number}: out of stock recorded",
  doneProposed: "{number}: alternative sent",
  doneDelivered: "{number} delivered",
  altDrawerTitle: "Alternatives in stock",
  noAlternatives: "No other size or colour in stock.",
  proposeVariant: "Propose size {size}, {color}",

  stockTitle: "Quick stock",
  requestable: "Requestable",
  notRequestable: "Blocked",
  available: "Available",
  unavailable: "Unavailable",
  addOne: "Add 1: {sku}",
  removeOne: "Remove 1: {sku}",
  setZero: "Set to 0: {sku}",
  toggleAvailability: "Availability: {sku}",
  quantity: "Quantity",
};

const dictionaries: Record<Locale, Dictionary> = { fr, en };

export type MessageVars = Record<string, string | number>;

export function translate(locale: Locale, key: MessageKey, vars: MessageVars = {}): string {
  return dictionaries[locale][key].replace(/\{(\w+)\}/g, (match, name: string) =>
    String(vars[name] ?? match),
  );
}

const statusLabels: Record<Locale, Record<TicketStatus, string>> = {
  fr: {
    PENDING: "En attente",
    FOUND: "Trouvé",
    ALTERNATIVE_PROPOSED: "Alternative proposée",
    ALTERNATIVE_ACCEPTED: "Alternative acceptée",
    ALTERNATIVE_DECLINED: "Alternative refusée",
    OUT_OF_STOCK: "Rupture",
    COMPLETED: "Livré",
    CANCELLED: "Annulé",
  },
  en: {
    PENDING: "Pending",
    FOUND: "Found",
    ALTERNATIVE_PROPOSED: "Alternative proposed",
    ALTERNATIVE_ACCEPTED: "Alternative accepted",
    ALTERNATIVE_DECLINED: "Alternative declined",
    OUT_OF_STOCK: "Out of stock",
    COMPLETED: "Delivered",
    CANCELLED: "Cancelled",
  },
};

export function statusLabel(locale: Locale, status: TicketStatus): string {
  return statusLabels[locale][status];
}

const connectionLabels: Record<Locale, Record<ConnectionStatus, string>> = {
  fr: {
    connecting: "Connexion",
    connected: "En direct",
    reconnecting: "Reconnexion",
    disconnected: "Hors ligne",
  },
  en: {
    connecting: "Connecting",
    connected: "Live",
    reconnecting: "Reconnecting",
    disconnected: "Offline",
  },
};

export function connectionLabel(locale: Locale, status: ConnectionStatus): string {
  return connectionLabels[locale][status];
}

const errorLabels: Record<Locale, Record<ClientErrorCode, string>> = {
  fr: {
    VALIDATION_ERROR: "Demande invalide. Vérifiez votre prénom et votre zone.",
    STORE_NOT_FOUND: "Magasin inconnu. Vérifiez la configuration.",
    PRODUCT_NOT_FOUND: "Cet article n'existe plus.",
    VARIANT_NOT_FOUND: "Cette variante n'existe plus.",
    TICKET_NOT_FOUND: "Cette demande n'existe plus.",
    VARIANT_OUT_OF_STOCK: "Cette variante vient de passer en rupture. Stock actualisé.",
    INVALID_TICKET_TRANSITION: "Cette demande a déjà été traitée par quelqu'un d'autre.",
    ALTERNATIVE_INVALID: "Cette alternative ne convient pas pour cette demande.",
    TICKET_ALREADY_RESOLVED: "Cette demande est déjà clôturée.",
    INTERNAL_ERROR: "Erreur du serveur. Réessayez.",
    NETWORK_ERROR: "Pas de réponse du serveur. Vérifiez la file avant de réessayer.",
  },
  en: {
    VALIDATION_ERROR: "Invalid request. Check your first name and zone.",
    STORE_NOT_FOUND: "Unknown store. Check the configuration.",
    PRODUCT_NOT_FOUND: "This item no longer exists.",
    VARIANT_NOT_FOUND: "This variant no longer exists.",
    TICKET_NOT_FOUND: "This request no longer exists.",
    VARIANT_OUT_OF_STOCK: "This variant just went out of stock. Stock refreshed.",
    INVALID_TICKET_TRANSITION: "Someone else already handled this request.",
    ALTERNATIVE_INVALID: "This alternative can't be used for this request.",
    TICKET_ALREADY_RESOLVED: "This request is already closed.",
    INTERNAL_ERROR: "Server error. Try again.",
    NETWORK_ERROR: "No response from the server. Check the queue before retrying.",
  },
};

export function errorLabel(locale: Locale, code: ClientErrorCode): string {
  return errorLabels[locale][code];
}

const zonesEn: Record<string, string> = {
  Femme: "Women",
  Homme: "Men",
  Chaussures: "Shoes",
  Accessoires: "Accessories",
  Caisse: "Checkout",
  Cabines: "Fitting rooms",
};

export function zoneLabel(locale: Locale, zone: string): string {
  return locale === "en" ? (zonesEn[zone] ?? zone) : zone;
}
