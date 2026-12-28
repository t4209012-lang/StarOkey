using StarOkey.Hubs;
app.UseDefaultFiles();
app.UseStaticFiles();
app.MapFallbackToFile("index.html");

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSignalR();
builder.Services.AddRazorPages();

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error");
    app.UseHsts();
}

app.UseHttpsRedirection();

// يقدّم wwwroot/index.html تلقائياً على المسار /
app.UseDefaultFiles();
app.UseStaticFiles();

app.UseRouting();
app.UseAuthorization();

app.MapRazorPages();
app.MapHub<OkeyHub>("/okeyHub");

app.Run();
