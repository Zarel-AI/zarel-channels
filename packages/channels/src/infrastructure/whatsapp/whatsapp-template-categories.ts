// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/** What Meta files a template under, which it prices and approves by: the values its descriptor accepts of a template's `category`, and the type its adapter submits. */
export const WHATSAPP_TEMPLATE_CATEGORIES = ['utility', 'marketing', 'authentication'] as const;
export type WhatsAppTemplateCategory = typeof WHATSAPP_TEMPLATE_CATEGORIES[number];
