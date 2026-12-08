/** Versioned intent identities are locale-independent; labels are presentation only. */
export const INTENT_CATALOG_VERSION = 1 as const;

export const INTENT_DOMAINS = [
  { id: 'coffee_tea', en: 'Coffee and tea', zh: '咖啡和茶' },
  { id: 'lunch_specials', en: 'Lunch specials', zh: '午餐优惠' },
  { id: 'bakery_desserts', en: 'Bakery and desserts', zh: '烘焙和甜点' },
  { id: 'hair_salon', en: 'Haircut and salon', zh: '理发和美发' },
  { id: 'nail_service', en: 'Nail service', zh: '美甲服务' },
  { id: 'massage_wellness', en: 'Massage and wellness', zh: '按摩和养生' },
  { id: 'fitness_classes', en: 'Fitness classes', zh: '健身课程' },
  { id: 'personal_training', en: 'Personal training', zh: '私人健身教练' },
  { id: 'language_tutoring', en: 'Language tutoring', zh: '语言辅导' },
  { id: 'math_science_tutoring', en: 'Math and science tutoring', zh: '数理辅导' },
  { id: 'device_repair', en: 'Device repair', zh: '设备维修' },
  { id: 'home_cleaning', en: 'Home cleaning', zh: '家庭清洁' },
  { id: 'pet_grooming', en: 'Pet grooming', zh: '宠物美容' },
  { id: 'pet_care', en: 'Dog walking and pet sitting', zh: '遛狗和宠物照看' },
  { id: 'event_photography', en: 'Event photography', zh: '活动摄影' },
  { id: 'local_rides', en: 'Local rides', zh: '本地搭车' },
  { id: 'used_books', en: 'Used books', zh: '二手书' },
  { id: 'used_electronics', en: 'Used electronics', zh: '二手电子产品' },
  { id: 'kids_items', en: 'Baby and kids items', zh: '母婴和儿童用品' },
  { id: 'furniture', en: 'Furniture', zh: '家具' },
] as const;

export type IntentDomainId = (typeof INTENT_DOMAINS)[number]['id'];
export type IntentSelection = {
  version: typeof INTENT_CATALOG_VERSION;
  intent: 'buy' | 'sell';
  domainTag: IntentDomainId;
  scope?: 'nearby' | 'place';
};

/** Parse untrusted persisted or wire data without accepting unknown future versions or fields. */
export function parseIntentSelection(value: unknown): IntentSelection | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some((key) => !['version', 'intent', 'domainTag', 'scope'].includes(key))) return null;
  if (data.version !== INTENT_CATALOG_VERSION || (data.intent !== 'buy' && data.intent !== 'sell')) return null;
  if (typeof data.domainTag !== 'string' || !INTENT_DOMAINS.some(({ id }) => id === data.domainTag)) return null;
  if (data.scope !== undefined && data.scope !== 'nearby' && data.scope !== 'place') return null;
  return {
    version: INTENT_CATALOG_VERSION, intent: data.intent, domainTag: data.domainTag as IntentDomainId,
    ...(data.scope !== undefined ? { scope: data.scope } : {}),
  };
}
