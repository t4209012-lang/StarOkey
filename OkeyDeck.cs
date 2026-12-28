using System;
using System.Collections.Generic;
using System.Linq;

namespace OkeyOnlineGame.Models
{
    public class OkeyDeck
    {
        public List<Tile> Tiles { get; private set; } = new();
        public Tile IndicatorTile { get; private set; } // حجر المؤشر المكشوف

        public void InitializeAndShuffle()
        {
            Tiles.Clear();
            int id = 1;
            var colors = new[] { TileColor.Red, TileColor.Black, TileColor.Blue, TileColor.Yellow };

            // إنشاء نسختين من كل رقم (1-13) لكل لون (104 أحجار)
            for (int copy = 0; copy < 2; copy++)
            {
                foreach (var color in colors)
                {
                    for (int num = 1; num <= 13; num++)
                    {
                        Tiles.Add(new Tile { Id = id++, Number = num, Color = color });
                    }
                }
            }

            // إضافة حجرين جوكر مزيفين (المجموع 106)
            Tiles.Add(new Tile { Id = id++, Number = 0, Color = TileColor.FakeJoker });
            Tiles.Add(new Tile { Id = id++, Number = 0, Color = TileColor.FakeJoker });

            // خلط عشوائي
            var rng = new Random();
            Tiles = Tiles.OrderBy(_ => rng.Next()).ToList();

            // سحب حجر المؤشر (يجب ألا يكون جوكر مزيف)
            IndicatorTile = Tiles.First(t => t.Color != TileColor.FakeJoker);
            Tiles.Remove(IndicatorTile);

            // تحديد رقم ولون الأوكي (الرقم التالي للمؤشر من نفس اللون)
            int okeyNumber = IndicatorTile.Number == 13 ? 1 : IndicatorTile.Number + 1;
            foreach (var tile in Tiles.Where(t => t.Color == IndicatorTile.Color && t.Number == okeyNumber))
            {
                tile.IsOkey = true;
            }
        }
    }
}