namespace OkeyOnlineGame.Models
{
    public enum TileColor { Red, Black, Blue, Yellow, FakeJoker }

    public class Tile
    {
        public int Id { get; set; } // معرف فريد من 1 إلى 106
        public int Number { get; set; } // من 1 إلى 13 (0 للجوكر المزيف)
        public TileColor Color { get; set; }
        public bool IsOkey { get; set; } // يتم تحديده بناءً على حجر المؤشر
    }
}