using System.Text;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Extensions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;

namespace Jellyfin.Plugin.MetadataToolkit.Web;

internal sealed class WebStartup(IServerConfigurationManager settings, IConfiguration configuration) : IStartupFilter
{
    private static readonly string Version = typeof(Plugin).Assembly.GetName().Version!.ToString();
    private const string Marker = "id=\"cosmobits-metadata-toolkit\"";
    private static readonly string Assets =
        $"<link rel=\"stylesheet\" href=\"../MetadataToolkit/Client.css?v={Version}\">" +
        $"<script {Marker} src=\"../MetadataToolkit/Client.js?v={Version}\" defer></script>";

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        if (configuration.HostWebClient())
        {
            var web = settings.GetNetworkConfiguration().BaseUrl.TrimEnd('/') + "/web/";
            app.Use((context, inner) =>
            {
                var request = context.Request;
                return (HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method))
                    && (request.Path.Equals(web) || request.Path.Equals(web + "index.html"))
                    ? ServeIndexAsync(context, inner) : inner(context);
            });
        }
        next(app);
    };

    internal static async Task ServeIndexAsync(HttpContext context, RequestDelegate next)
    {
        var request = context.Request;
        var response = context.Response;
        var original = response.Body;
        var method = request.Method;
        // Ask the original Web pipeline for a complete, uncompressed shell. Leave other responses alone.
        string[] headers = ["Accept-Encoding", "Range", "If-Range", "If-None-Match", "If-Modified-Since"];
        var saved = headers.Where(request.Headers.ContainsKey).ToDictionary(h => h, h => request.Headers[h]);
        using var captured = new MemoryStream();
        try
        {
            foreach (var key in saved.Keys) request.Headers.Remove(key);
            request.Method = HttpMethods.Get;
            response.Body = captured;
            await next(context);
        }
        finally
        {
            response.Body = original;
            request.Method = method;
            foreach (var (key, value) in saved) request.Headers[key] = value;
        }

        if (!response.HasStarted && response.StatusCode == StatusCodes.Status200OK
            && response.Headers.ContentEncoding.Count == 0
            && response.ContentType?.StartsWith("text/html", StringComparison.OrdinalIgnoreCase) == true)
        {
            var html = Encoding.UTF8.GetString(captured.GetBuffer(), 0, checked((int)captured.Length));
            var end = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            if (end >= 0 && !html.Contains(Marker, StringComparison.Ordinal))
            {
                var modified = Encoding.UTF8.GetBytes(html.Insert(end, Assets));
                response.ContentLength = modified.Length;
                response.Headers.Remove("ETag");
                response.Headers.Remove("Last-Modified");
                response.Headers.Remove("Accept-Ranges");
                response.Headers.CacheControl = "no-store";
                if (!HttpMethods.IsHead(method)) await original.WriteAsync(modified, context.RequestAborted);
                return;
            }
        }

        if (!HttpMethods.IsHead(method))
        {
            captured.Position = 0;
            await captured.CopyToAsync(original, context.RequestAborted);
        }
    }
}
