<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\GetStatus;

use Padosoft\OpenApi\Definition\Access;
use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class GetStatusEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.status',
            method: 'GET',
            path: '/books/status',
            handler: GetStatusHandler::class,
            input: GetStatusInput::class,
            agent: Agent::read(),
            responses: [200 => 'CatalogStatus.json'],
            access: Access::Public,
        );
    }
}
