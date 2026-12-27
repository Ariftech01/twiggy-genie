import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../backend/.env') });

const prisma = new PrismaClient();

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

async function main() {
  const datasetDir = path.resolve(__dirname, '../dataset');
  const restaurantsRaw: RawRestaurant[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, 'restaurants.json'), 'utf8')
  );
  const dishesRaw: RawDish[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, 'dishes.json'), 'utf8')
  );

  console.log(
    `Seeding ${restaurantsRaw.length} restaurants and ${dishesRaw.length} dishes (preserving original IDs)...`
  );

  const isPostgres = (process.env.DATABASE_URL || '').startsWith('postgres');

  if (isPostgres) {
    // Fast, single-statement idempotent bulk inserts for remote PostgreSQL
    await prisma.restaurant.createMany({
      data: restaurantsRaw.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      })),
      skipDuplicates: true,
    });

    const chunkSize = 500;
    for (let i = 0; i < dishesRaw.length; i += chunkSize) {
      const slice = dishesRaw.slice(i, i + chunkSize);
      await prisma.dish.createMany({
        data: slice.map((d) => ({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergensJson: JSON.stringify(d.allergens ?? []),
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        })),
        skipDuplicates: true,
      });
    }
  } else {
    // Upsert restaurants in batches for local SQLite dev
    const restBatchSize = 30;
    for (let i = 0; i < restaurantsRaw.length; i += restBatchSize) {
      const slice = restaurantsRaw.slice(i, i + restBatchSize);
      await prisma.$transaction(
        slice.map((r) =>
          prisma.restaurant.upsert({
            where: { id: r.id },
            update: {
              name: r.name,
              city: r.city,
              cuisine: r.cuisine,
              description: r.description,
              lat: r.lat,
              lng: r.lng,
              rating: r.rating,
              openHours: r.open_hours,
              isOpen: r.is_open,
              priceBand: r.price_band,
            },
            create: {
              id: r.id,
              name: r.name,
              city: r.city,
              cuisine: r.cuisine,
              description: r.description,
              lat: r.lat,
              lng: r.lng,
              rating: r.rating,
              openHours: r.open_hours,
              isOpen: r.is_open,
              priceBand: r.price_band,
            },
          })
        )
      );
    }

    // Upsert dishes in batches using transactions for fast deterministic seeding
    const batchSize = 150;
    for (let i = 0; i < dishesRaw.length; i += batchSize) {
      const slice = dishesRaw.slice(i, i + batchSize);
      await prisma.$transaction(
        slice.map((d) =>
          prisma.dish.upsert({
            where: { id: d.id },
            update: {
              restaurantId: d.restaurant_id,
              name: d.name,
              vegType: d.veg_type,
              jainFriendly: d.jain_friendly,
              spiceLevel: d.spice_level,
              allergensJson: JSON.stringify(d.allergens ?? []),
              price: d.price,
              prepMinutes: d.prep_minutes,
              rating: d.rating,
            },
            create: {
              id: d.id,
              restaurantId: d.restaurant_id,
              name: d.name,
              vegType: d.veg_type,
              jainFriendly: d.jain_friendly,
              spiceLevel: d.spice_level,
              allergensJson: JSON.stringify(d.allergens ?? []),
              price: d.price,
              prepMinutes: d.prep_minutes,
              rating: d.rating,
            },
          })
        )
      );
    }
  }

  const rCount = await prisma.restaurant.count();
  const dCount = await prisma.dish.count();
  console.log(`Seed complete! Database now has ${rCount} restaurants and ${dCount} dishes.`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
