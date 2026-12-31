using System.Text;
using Jellyfin.Plugin.MetadataToolkit.Web;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Xunit;

namespace Jellyfin.Plugin.MetadataToolkit.Tests;

public class WebTests
{
    [Theory]
    [InlineData("GET")]
    [InlineData("HEAD")]
    public async Task ServesOneLoaderAndRestoresHeaders(string method)
    {
        const string original = "<html><body>✓</body></html>";
        var context = new DefaultHttpContext();
        context.Request.Method = method;
        context.Request.Headers.AcceptEncoding = "gzip, br";
        context.Request.Headers.IfNoneMatch = "old";
        context.Request.Headers.Range = "bytes=0-20";
        using var output = new MemoryStream();
        context.Response.Body = output;
        await WebStartup.ServeIndexAsync(context, async inner =>
        {
            Assert.Equal("GET", inner.Request.Method);
            Assert.Empty(inner.Request.Headers);
            inner.Response.ContentType = "text/html; charset=utf-8";
            inner.Response.Headers.ETag = "old";
            await inner.Response.WriteAsync(original);
        });
        Assert.Equal(method, context.Request.Method);
        Assert.Equal("gzip, br", context.Request.Headers.AcceptEncoding.ToString());
        Assert.Equal(3, context.Request.Headers.Count);
        Assert.True(context.Response.ContentLength > Encoding.UTF8.GetByteCount(original));
        Assert.Empty(context.Response.Headers.ETag.ToString());
        if (method == "GET")
        {
            var html = Encoding.UTF8.GetString(output.ToArray());
            Assert.Contains("✓", html);
            Assert.Contains("../MetadataToolkit/Client.css?v=", html);
            Assert.Single(html.Split("../MetadataToolkit/Client.js?v=").Skip(1));
            Assert.Equal(output.Length, context.Response.ContentLength);
        }
        else
        {
            Assert.Empty(output.ToArray());
        }
    }

    [Theory]
    [InlineData(403, "text/html", "<body>Denied</body>")]
    [InlineData(200, "text/plain", "<body>Other</body>")]
    [InlineData(200, "text/html", "<body><script id=\"cosmobits-metadata-toolkit\"></script></body>")]
    public async Task PreservesUnrelatedOrDecoratedResponses(int status, string type, string original)
    {
        var context = new DefaultHttpContext();
        using var output = new MemoryStream();
        context.Response.Body = output;
        await WebStartup.ServeIndexAsync(context, inner =>
        {
            inner.Response.StatusCode = status;
            inner.Response.ContentType = type;
            return inner.Response.WriteAsync(original);
        });
        Assert.Equal(original, Encoding.UTF8.GetString(output.ToArray()));
    }

    [Fact]
    public void EditorFeaturesAreBundled()
    {
        var controller = new ClientController { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
        var script = controller.Javascript().Content;
        Assert.Contains("window.MetadataToolkit =", script);
        Assert.Contains("mtk-fast-reset", script);
        Assert.Contains("mtk-remove-all", script);
        Assert.Contains("mtk-bulk", script);
        Assert.Contains("mtk-smart-fill", script);
        Assert.Contains("function filenameDates(", script);
        var css = controller.Css().Content;
        Assert.Contains(".mtk-bulk", css);
        Assert.Contains(".mtk-editor-footer", css);
    }
}
