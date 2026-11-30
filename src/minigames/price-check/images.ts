/* Photos from Wikimedia Commons (freely licensed files only, resized to WebP); the photos are in public/img/schaetzboss/.
   Each one credits its author and licence and links to its Commons page (shown under the photo). Items without one show their emoji.
   To add one: pick a free file on Commons, save it as public/img/schaetzboss/<item id>.webp (max 480x360) and add a line here. */
// Photos switched off for now (testing the Cloudflare build). To bring them back: git revert this commit.
export const ITEM_IMAGES: Record<string, { src: string; w: number; h: number; credit: string; page: string }> = {};
