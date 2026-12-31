using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.MetadataToolkit;

public sealed class PluginConfiguration : BasePluginConfiguration { }

public sealed class Plugin(IApplicationPaths paths, IXmlSerializer serializer)
    : BasePlugin<PluginConfiguration>(paths, serializer)
{
    public const string PluginId = "3b074bc1-9524-4983-89c9-2a9635dac354";

    public override Guid Id { get; } = Guid.Parse(PluginId);
    public override string Name => "Metadata Toolkit";
    public override string Description => "Fill movie metadata from filenames, reset titles and remove artwork in Jellyfin Web.";
}

public sealed class ServiceRegistrator : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection services, IServerApplicationHost applicationHost)
        => services.AddTransient<IStartupFilter, Web.WebStartup>();
}
