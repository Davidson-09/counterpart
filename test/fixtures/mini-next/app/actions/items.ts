'use server'
import { createClient } from '@/utils/supabase'
export async function getItem(id: string) {
  const s = await createClient()
  return s.from('items').select('*').eq('id', id)
}
export async function saveItem(x: unknown) {
  const base = process.env.ITEMS_API_URL
  const s = await createClient()
  await s.from('item_audit').insert(x)
  return s.from('items').upsert(x)
}
export async function unused() { return 1 }
