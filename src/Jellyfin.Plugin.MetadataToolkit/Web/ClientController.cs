using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.MetadataToolkit.Web;

// Only static assets are public. All library reads and writes use Jellyfin's authenticated API.
[ApiController]
[Route("MetadataToolkit")]
[AllowAnonymous]
public sealed class ClientController : ControllerBase
{
    private static readonly Lazy<string> Script = new(() => "(() => {\n'use strict';\n" + string.Join("\n;\n",
        Read("core.js"), Read("filename.js"), Read("smart-fill.js"), Read("editors.js"), Read("bulk.js")) + "\n})();");
    private static readonly Lazy<string> Styles = new(() => Read("editors.css") + "\n" + Read("bulk.css"));

    [HttpGet("Client.js")]
    public ContentResult Javascript() => Asset(Script.Value, "text/javascript");

    [HttpGet("Client.css")]
    public ContentResult Css() => Asset(Styles.Value, "text/css");

    private ContentResult Asset(string value, string type)
    {
        Response.Headers.CacheControl = "no-cache";
        return Content(value, type + "; charset=utf-8");
    }

    private static string Read(string name)
    {
        using var stream = typeof(Plugin).Assembly.GetManifestResourceStream($"Jellyfin.Plugin.MetadataToolkit.Web.{name}")
            ?? throw new InvalidOperationException($"Missing asset {name}");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
