using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;
using StarOkey; // عدّل الـ namespace إذا كان اسم Hub مختلفاً

var builder = WebApplication.CreateBuilder(args);

// ربط المنفذ الذي توفره Railway (أو المنصات السحابية) تلقائياً
var port = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrWhiteSpace(port))
{
    builder.WebHost.UseUrls($"http://0.0.0.0:{port}");
}

builder.Services.AddSignalR();

var app = builder.Build();

// تحديد مكان ملفات الواجهة (يفضل wwwroot/index.html، وإذا لم يوجد يستخدم جذر المشروع)
var wwwrootPath = Path.Combine(app.Environment.ContentRootPath, "wwwroot");
var hasWwwrootIndex = File.Exists(Path.Combine(wwwrootPath, "index.html"));
var hasRootIndex = File.Exists(Path.Combine(app.Environment.ContentRootPath, "index.html"));

if (hasWwwrootIndex)
{
    app.UseDefaultFiles();
    app.UseStaticFiles();
}
else if (hasRootIndex)
{
    var rootProvider = new PhysicalFileProvider(app.Environment.ContentRootPath);
    app.UseDefaultFiles(new DefaultFilesOptions
    {
        FileProvider = rootProvider,
        DefaultFileNames = ["index.html"]
    });
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = rootProvider
    });
}

app.MapHub<OkeyHub>("/okeyHub");

if (hasWwwrootIndex)
{
    app.MapFallbackToFile("index.html");
}
else if (hasRootIndex)
{
    app.MapGet("/", async context =>
    {
        context.Response.ContentType = "text/html; charset=utf-8";
        await context.Response.SendFileAsync(Path.Combine(app.Environment.ContentRootPath, "index.html"));
    });
}

app.Run();
